import os
import uuid
import logging
import asyncio
from typing import Dict, List, Set, Any
from datetime import datetime, timezone
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, HTTPException, status, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware
from pydantic import ValidationError

from backend.schemas import SensorReading, FogProcessedEvent, Alert, Incident
from backend.services.fog_processor import FogProcessor
from backend.services.aws_client import AWSClient

# Configure Logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("edgecool.main")

app = FastAPI(
    title="EdgeCool AI - Fog Node API",
    description="Intelligent server rack telemetry monitoring, processing, and alerting system.",
    version="1.0.0"
)

# CORS Configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # In production, specify frontend URL
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Services
processor = FogProcessor()
aws_client = AWSClient()

# In-Memory Database (for local operations & dashboard API)
racks_latest_state: Dict[str, FogProcessedEvent] = {}
racks_history: Dict[str, List[FogProcessedEvent]] = {}
active_alerts: List[Alert] = []
incidents_db: Dict[str, Incident] = {}

# KPI Counters for Dashboard
total_raw_readings = 0
total_sent_readings = 0
estimated_kb_per_message = 0.5  # JSON size estimate
cloud_cost_per_message = 0.000004  # SQS + Lambda + DynamoDB cost estimate

# Outage & Migration States
cloud_outage = False
active_migrations: Dict[str, List[str]] = {}

# WebSocket Connection Manager
class ConnectionManager:
    def __init__(self):
        self.active_connections: Set[WebSocket] = set()

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.add(websocket)
        logger.info(f"New WebSocket connection. Total clients: {len(self.active_connections)}")

    def disconnect(self, websocket: WebSocket):
        self.active_connections.remove(websocket)
        logger.info(f"WebSocket disconnected. Total clients: {len(self.active_connections)}")

    async def broadcast(self, message: dict):
        disconnected = []
        for connection in self.active_connections:
            try:
                await connection.send_json(message)
            except Exception:
                disconnected.append(connection)
        
        for conn in disconnected:
            self.disconnect(conn)

manager = ConnectionManager()

async def manage_incidents(processed_event: FogProcessedEvent):
    """
    Checks the processed event to automatically trigger or resolve incidents.
    Also handles closed-loop workload migration triggers.
    """
    rack_id = processed_event.rackId
    
    # Check if a critical condition is met
    has_critical_condition = (
        processed_event.healthScore < 40.0 or 
        processed_event.metrics["temperature"] > 38.0 or  # Trigger migration at 38°C
        processed_event.metrics["fan"] < 300.0
    )
    
    # Check if there is an active incident for this rack
    existing_incident = next(
        (inc for inc in incidents_db.values() if inc.rackId == rack_id and inc.status != "RESOLVED"),
        None
    )
    
    if has_critical_condition:
        # Trigger closed-loop Workload Migration if not already active
        if rack_id not in active_migrations:
            all_racks = list(racks_latest_state.values())
            # Find top 3 healthy destination racks (excluding self)
            healthy_targets = [
                r.rackId for r in sorted(
                    all_racks, key=lambda x: x.healthScore, reverse=True
                ) if r.rackId != rack_id and r.status == "Healthy"
            ][:3]
            
            if healthy_targets:
                active_migrations[rack_id] = healthy_targets
                logger.warning(f"Workload Migration Protocol initiated: Shifting 45% load from {rack_id} to {healthy_targets}")
                await manager.broadcast({
                    "type": "workload_migration",
                    "source": rack_id,
                    "targets": healthy_targets,
                    "amount": 45.0
                })

        if not existing_incident:
            # Create a new incident
            severity = "CRITICAL"
            if processed_event.metrics["temperature"] > 43.0 or processed_event.metrics["fan"] < 100.0:
                severity = "EMERGENCY"
                
            trigger_metric = "health"
            trigger_val = processed_event.healthScore
            desc = f"Rack Health Score dropped to {processed_event.healthScore}."
            
            if processed_event.metrics["temperature"] > 40.0:
                trigger_metric = "temperature"
                trigger_val = processed_event.metrics["temperature"]
                desc = f"Rack temperature critical: {trigger_val}°C."
            elif processed_event.metrics["fan"] < 300.0:
                trigger_metric = "fan"
                trigger_val = processed_event.metrics["fan"]
                desc = f"Cooling fan malfunction: Speed {trigger_val} RPM."

            inc_id = f"inc-{uuid.uuid4().hex[:6]}"
            new_incident = Incident(
                id=inc_id,
                rackId=rack_id,
                timestamp=processed_event.timestamp,
                metric=trigger_metric,
                triggerValue=trigger_val,
                status="ACTIVE",
                severity=severity,
                description=desc
            )
            incidents_db[inc_id] = new_incident
            logger.warning(f"Incident triggered for rack {rack_id}: {desc}")
    else:
        # Resolve migration and load balancing if health recovers
        if rack_id in active_migrations and processed_event.healthScore > 75.0:
            active_migrations.pop(rack_id, None)
            logger.info(f"Workload Migration completed for {rack_id}. Baseline load restored.")
            await manager.broadcast({
                "type": "workload_migration_recover",
                "source": rack_id
            })

        # If conditions are normal, auto-resolve incident after health recovers
        if existing_incident and processed_event.healthScore > 75.0:
            existing_incident.status = "RESOLVED"
            logger.info(f"Incident {existing_incident.id} auto-resolved. Rack {rack_id} health recovered.")

@app.post("/api/sensors", status_code=status.HTTP_201_CREATED)
async def receive_sensor_data(reading: SensorReading, background_tasks: BackgroundTasks):
    global total_raw_readings, total_sent_readings
    total_raw_readings += 1

    try:
        # 1. Process event locally at the Fog Node
        processed_event = processor.process_reading(reading)
        
        # 2. Update local state
        rack_id = processed_event.rackId
        racks_latest_state[rack_id] = processed_event
        
        if rack_id not in racks_history:
            racks_history[rack_id] = []
        racks_history[rack_id].append(processed_event)
        if len(racks_history[rack_id]) > 50:
            racks_history[rack_id].pop(0)

        # Update global alert list
        for alert in processed_event.alerts:
            active_alerts.insert(0, alert)
        if len(active_alerts) > 100:
            active_alerts.pop()

        # Handle incidents
        await manage_incidents(processed_event)

        # 3. Stream live update to connected Dashboard clients
        ws_payload = {
            "type": "telemetry",
            "data": processed_event.model_dump()
        }
        background_tasks.add_task(manager.broadcast, ws_payload)

        # 4. Filter and publish significant events to SQS/Cloud
        if processed_event.isSignificant:
            total_sent_readings += 1
            # Publish to queue asynchronously (supporting simulated cloud outage)
            background_tasks.add_task(aws_client.publish_to_queue, processed_event.model_dump(), force_cache=cloud_outage)
            
            # Periodically attempt to flush local cache if online and not in simulated outage
            if not aws_client.mock_mode and not cloud_outage:
                background_tasks.add_task(aws_client.flush_offline_cache)

        return {"status": "success", "isSignificant": processed_event.isSignificant}

    except Exception as e:
        logger.error(f"Error processing sensor telemetry: {e}")
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Fog Node processing error: {str(e)}"
        )

@app.get("/api/racks", response_model=List[FogProcessedEvent])
async def get_all_racks():
    return list(racks_latest_state.values())

@app.get("/api/racks/{rack_id}")
async def get_rack_details(rack_id: str):
    if rack_id not in racks_latest_state:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Rack {rack_id} not found."
        )
    return {
        "latest": racks_latest_state[rack_id],
        "history": racks_history[rack_id]
    }

@app.get("/api/dashboard")
async def get_dashboard_summary():
    racks = list(racks_latest_state.values())
    total_racks = len(racks)
    
    if total_racks == 0:
        return {
            "totalRacks": 0,
            "healthy": 0,
            "warning": 0,
            "critical": 0,
            "failure": 0,
            "avgTemp": 0,
            "avgCpu": 0,
            "totalPower": 0,
            "bandwidthSavedPct": 0,
            "bandwidthSavedKb": 0,
            "cloudCostSaved": 0,
            "activeIncidents": 0,
            "offlineCacheCount": aws_client.get_offline_cache_count(),
            "mockMode": aws_client.mock_mode,
            "cloudOutage": cloud_outage,
            "activeMigrations": active_migrations
        }
        
    healthy = sum(1 for r in racks if r.status == "Healthy")
    warning = sum(1 for r in racks if r.status == "Warning")
    critical = sum(1 for r in racks if r.status == "Critical")
    failure = sum(1 for r in racks if r.status == "Failure")
    
    avg_temp = sum(r.metrics["temperature"] for r in racks) / total_racks
    avg_cpu = sum(r.metrics["cpu"] for r in racks) / total_racks
    total_power = sum(r.metrics["power"] for r in racks)
    
    # Compute savings
    bandwidth_saved_pct = 0.0
    bandwidth_saved_kb = 0.0
    cloud_cost_saved = 0.0
    
    if total_raw_readings > 0:
        saved_messages = total_raw_readings - total_sent_readings
        bandwidth_saved_pct = round((saved_messages / total_raw_readings) * 100.0, 1)
        bandwidth_saved_kb = round(saved_messages * estimated_kb_per_message, 1)
        cloud_cost_saved = round(saved_messages * cloud_cost_per_message, 4)

    active_inc_count = sum(1 for inc in incidents_db.values() if inc.status != "RESOLVED")

    return {
        "totalRacks": total_racks,
        "healthy": healthy,
        "warning": warning,
        "critical": critical,
        "failure": failure,
        "avgTemp": round(avg_temp, 1),
        "avgCpu": round(avg_cpu, 1),
        "totalPower": round(total_power, 1),
        "bandwidthSavedPct": bandwidth_saved_pct,
        "bandwidthSavedKb": bandwidth_saved_kb,
        "cloudCostSaved": cloud_cost_saved,
        "activeIncidents": active_inc_count,
        "offlineCacheCount": aws_client.get_offline_cache_count(),
        "mockMode": aws_client.mock_mode,
        "cloudOutage": cloud_outage,
        "activeMigrations": active_migrations
    }

@app.get("/api/alerts", response_model=List[Alert])
async def get_alerts():
    return active_alerts[:50]  # Return last 50 alerts

@app.get("/api/incidents", response_model=List[Incident])
async def get_incidents():
    return list(incidents_db.values())

@app.post("/api/incidents/{incident_id}/acknowledge")
async def acknowledge_incident(incident_id: str):
    if incident_id not in incidents_db:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Incident {incident_id} not found."
        )
    incident = incidents_db[incident_id]
    if incident.status == "ACTIVE":
        incident.status = "ACKNOWLEDGED"
        # Broadcast the incident change
        await manager.broadcast({
            "type": "incident_update",
            "data": incident.model_dump()
        })
    return incident

@app.post("/api/incidents/{incident_id}/resolve")
async def resolve_incident(incident_id: str):
    if incident_id not in incidents_db:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Incident {incident_id} not found."
        )
    incident = incidents_db[incident_id]
    incident.status = "RESOLVED"
    # Broadcast the incident change
    await manager.broadcast({
        "type": "incident_update",
        "data": incident.model_dump()
    })
    return incident

@app.get("/api/analytics")
async def get_historical_analytics():
    # Return aggregated data trends
    # In Mock mode, we simulate analytics by looking at current average metrics
    return {
        "labels": ["00:00", "04:00", "08:00", "12:00", "16:00", "20:00"],
        "datasets": {
            "temperature": [22.4, 21.8, 24.1, 26.5, 25.8, 23.2],
            "cpu": [45.2, 35.8, 55.4, 72.1, 68.4, 49.3],
            "power": [4200, 3800, 5200, 6800, 6100, 4800],
            "efficiency": [94.2, 95.8, 91.4, 88.2, 90.1, 93.5]
        }
    }

@app.post("/api/racks/{rack_id}/test-event")
async def trigger_test_event(rack_id: str, event_type: str):
    """
    Utility endpoint to inject virtual faults for system demonstration.
    event_type: 'cpu_spike', 'fan_failure', 'temp_spike', 'recover'
    """
    # Simply send back a mock flag for the simulator or configure custom overrides.
    # In this mock API we'll store a global config that the simulator could fetch, 
    # but for simplicity we broadcast an instruction or let the simulator know.
    # For now, return confirmation.
    logger.info(f"Received request to trigger test event {event_type} on rack {rack_id}")
    await manager.broadcast({
        "type": "trigger_simulation_fault",
        "rackId": rack_id,
        "faultType": event_type
    })
    return {"status": "triggered", "rackId": rack_id, "eventType": event_type}

async def flush_cache_with_progress():
    """
    Gradually flushes offline cached files to SQS, broadcasting progress events to frontend.
    """
    cache_file = os.path.join(os.path.dirname(os.path.abspath(__file__)), "cache", "offline_cache.jsonl")
    if not os.path.exists(cache_file):
        return
    try:
        with open(cache_file, "r") as f:
            lines = [line.strip() for line in f if line.strip()]
    except Exception as e:
        logger.error(f"Failed to read cache file: {e}")
        return
        
    total = len(lines)
    if total == 0:
        return
        
    logger.info(f"Background thread: flushing {total} cached messages to SQS...")
    success_count = 0
    failed_lines = []
    
    for idx, line_str in enumerate(lines):
        # Stop flushing if the outage gets re-enabled during sync
        if cloud_outage:
            failed_lines.extend(lines[idx:])
            break
            
        try:
            event_data = json.loads(line_str)
            # Try actual publish (pass force_cache=False to push to SQS/Mock file)
            aws_client.publish_to_queue(event_data, force_cache=False)
            success_count += 1
        except Exception as e:
            logger.error(f"Failed to flush line: {e}")
            failed_lines.append(line_str + "\n")
            
        # Broadcast progress
        await manager.broadcast({
            "type": "cache_flush_progress",
            "sent": success_count,
            "total": total
        })
        # Sleep briefly (100ms) to allow visual rendering of progress bar on UI
        await asyncio.sleep(0.1)
        
    # Write back any failed lines, or delete cache
    try:
        if failed_lines:
            with open(cache_file, "w") as f:
                f.writelines(failed_lines)
        else:
            if os.path.exists(cache_file):
                os.remove(cache_file)
    except Exception as e:
        logger.error(f"Failed to clean cache file: {e}")
        
    await manager.broadcast({
        "type": "cache_flush_complete",
        "sent": success_count,
        "total": total,
        "offlineCacheCount": aws_client.get_offline_cache_count()
    })

@app.post("/api/cloud/toggle-outage")
async def toggle_cloud_outage(background_tasks: BackgroundTasks):
    global cloud_outage
    cloud_outage = not cloud_outage
    
    # Broadcast status change
    await manager.broadcast({
        "type": "cloud_status",
        "cloudOutage": cloud_outage,
        "offlineCacheCount": aws_client.get_offline_cache_count()
    })
    
    # Trigger background cache flush when coming back online
    if not cloud_outage:
        background_tasks.add_task(flush_cache_with_progress)
        
    logger.warning(f"Cloud Network Link Outage: {'OFFLINE (LOCAL CACHE ON)' if cloud_outage else 'ONLINE (RECONNECTING)'}")
    return {"cloudOutage": cloud_outage, "offlineCacheCount": aws_client.get_offline_cache_count()}

# WebSocket Endpoint
@app.websocket("/ws/live")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        # Keep connection open and send initial baseline configurations
        await websocket.send_json({
            "type": "welcome",
            "message": "Connected to EdgeCool AI Fog Node Real-Time Stream",
            "config": {
                "mockMode": aws_client.mock_mode,
                "sqsUrl": aws_client.sqs_url
            }
        })
        while True:
            # Keep-alive loop
            data = await websocket.receive_text()
            # If clients send messages, we can parse them here (e.g. commands)
    except WebSocketDisconnect:
        manager.disconnect(websocket)
    except Exception as e:
        logger.error(f"WebSocket error: {e}")
        manager.disconnect(websocket)

# Serve React static assets in production (built by CI/CD)
try:
    from fastapi.staticfiles import StaticFiles
    from fastapi.responses import FileResponse
    static_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "static")
    if os.path.exists(static_dir):
        app.mount("/", StaticFiles(directory=static_dir, html=True), name="static")
        logger.info(f"Mounted production React static assets from {static_dir}")
        
        # Route fallback for React Router SPA paths
        @app.exception_handler(404)
        async def spa_fallback(request, exc):
            return FileResponse(os.path.join(static_dir, "index.html"))
except Exception as e:
    logger.error(f"Failed to mount React static files: {e}")

