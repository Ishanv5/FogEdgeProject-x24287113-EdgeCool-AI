import time
import random
import requests
import asyncio
import json
import logging
from datetime import datetime, timezone

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] Simulator: %(message)s")
logger = logging.getLogger("simulator")

API_URL = "http://localhost:8000/api/sensors"
WS_URL = "ws://localhost:8000/ws/live"
NUM_RACKS = 100

class VirtualRack:
    def __init__(self, rack_id: str):
        self.rack_id = rack_id
        # Baselines
        self.base_temp = 21.0
        self.base_humidity = 40.0
        self.base_fan = 1200.0
        
        # Current states
        self.temperature = 22.0
        self.humidity = 42.0
        self.cpu = 20.0
        self.memory = 30.0
        self.disk = 45.0
        self.fan = 1200.0
        self.power = 250.0
        self.airflow = 12.0
        self.network = 150.0
        self.vibration = 0.05
        
        # Timing states
        self.last_reported = 0.0
        self.sampling_interval = 20  # Start healthy (20s)
        self.status = "Healthy"

        # Fault injections
        self.fault_cpu_spike = False
        self.fault_fan_failure = False
        self.fault_temp_spike = False
        self.fault_timer = 0.0

        # Migration workload offsets
        self.migration_source_penalty = 0.0
        self.migration_target_bonus = 0.0

    def tick(self, current_time: float):
        # 1. Age fault timer
        if self.fault_timer > 0:
            self.fault_timer -= 1.0
            if self.fault_timer <= 0:
                self.clear_faults()

        # 2. Simulate metrics based on state and faults
        if self.fault_cpu_spike:
            self.cpu = random.uniform(94.0, 99.0)
            self.memory = random.uniform(85.0, 92.0)
        else:
            # Normal server load fluctuations (impacted by workload migration adjustments)
            base_cpu = self.cpu + random.uniform(-10.0, 10.0)
            self.cpu = max(5.0, min(100.0, base_cpu - self.migration_source_penalty + self.migration_target_bonus))
            self.memory = max(10.0, min(95.0, self.memory + random.uniform(-2.0, 2.0)))
        
        # Disk slowly grows
        self.disk = max(10.0, min(99.0, self.disk + random.uniform(-0.01, 0.03)))

        # Simulate Fan Speed: adapts to CPU and temp
        if self.fault_fan_failure:
            self.fan = random.uniform(0.0, 50.0)
            self.airflow = random.uniform(0.0, 1.0)
            self.vibration = random.uniform(0.01, 0.05)  # Quiet when stopped
        else:
            # Expected Fan RPM = 1000 + (CPU * 15) + (Temp * 20)
            target_fan = 1000.0 + (self.cpu * 12.0) + (self.temperature * 15.0)
            # Smooth fan response
            self.fan = max(800.0, min(3000.0, self.fan + (target_fan - self.fan) * 0.1 + random.uniform(-30, 30)))
            self.airflow = max(5.0, min(25.0, (self.fan / 150.0) + random.uniform(-0.5, 0.5)))
            # Vibration increases with fan speed
            self.vibration = max(0.01, min(1.0, (self.fan / 4000.0) * 0.5 + random.uniform(-0.02, 0.02)))
            if self.fan > 2600.0:
                self.vibration += random.uniform(0.1, 0.2)  # High fan rattling

        # Simulate Temperature (highly dependent on CPU and fan speed/airflow)
        # Heat added by CPU. Heat removed by Fan / Airflow.
        heat_generated = (self.cpu / 100.0) * 5.0
        cooling_capacity = (self.fan / 3000.0) * 3.5 + (self.airflow / 20.0) * 1.5
        
        if self.fault_temp_spike:
            # Massive temp climb due to HVAC register blockage
            heat_generated += 6.0
            cooling_capacity *= 0.2
            
        temp_delta = heat_generated - cooling_capacity
        self.temperature = max(16.0, min(55.0, self.temperature + temp_delta * 0.05 + random.uniform(-0.1, 0.1)))
        
        # Simulate Humidity
        # High fan reduces relative humidity slightly, high temperature reduces it
        self.humidity = max(10.0, min(80.0, self.humidity + random.uniform(-0.5, 0.5) - (self.temperature - 22.0) * 0.1))

        # Simulate Power Consumption (Watts)
        # Base power 150W + CPU draw + Fan draw
        self.power = 150.0 + (self.cpu * 4.5) + (self.fan * 0.05) + random.uniform(-10.0, 10.0)

        # Network traffic (bursty)
        if random.random() < 0.1:  # burst
            self.network = random.uniform(400.0, 900.0)
        else:
            self.network = max(10.0, min(1000.0, self.network + random.uniform(-20.0, 20.0)))

        # 3. Dynamic intervals (synced with health status)
        # We calculate status locally in simulator just to match sampling frequency
        score = 100.0
        if self.temperature > 30.0:
            score -= (self.temperature - 30.0) * 3.5
        if self.cpu > 80.0:
            score -= 15.0
        if self.fault_fan_failure:
            score -= 40.0
        if self.vibration > 0.4:
            score -= 20.0

        if score >= 80.0:
            self.sampling_interval = 20
        elif score >= 50.0:
            self.sampling_interval = 10
        elif score >= 30.0:
            self.sampling_interval = 5
        else:
            self.sampling_interval = 2

    def trigger_fault(self, fault_type: str):
        self.fault_timer = 120.0  # Fault lasts 120 ticks (seconds)
        if fault_type == "cpu_spike":
            self.fault_cpu_spike = True
            logger.info(f"Fault injected: CPU Spike on {self.rack_id}")
        elif fault_type == "fan_failure":
            self.fault_fan_failure = True
            logger.info(f"Fault injected: Fan Failure on {self.rack_id}")
        elif fault_type == "temp_spike":
            self.fault_temp_spike = True
            logger.info(f"Fault injected: Temperature Spike on {self.rack_id}")
        elif fault_type == "recover":
            self.clear_faults()

    def clear_faults(self):
        self.fault_cpu_spike = False
        self.fault_fan_failure = False
        self.fault_temp_spike = False
        self.fault_timer = 0.0
        logger.info(f"Faults cleared on {self.rack_id}")

    def generate_payload(self) -> dict:
        return {
            "rackId": self.rack_id,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "temperature": round(self.temperature, 2),
            "humidity": round(self.humidity, 1),
            "cpu": round(self.cpu, 1),
            "memory": round(self.memory, 1),
            "disk": round(self.disk, 1),
            "fan": round(self.fan, 0),
            "power": round(self.power, 1),
            "airflow": round(self.airflow, 1),
            "network": round(self.network, 1),
            "vibration": round(self.vibration, 3)
        }

async def ws_listener(racks: dict):
    """
    WebSocket client listening for interactive fault injections from dashboard
    """
    while True:
        try:
            import websockets
            logger.info(f"Connecting to simulator WebSocket at {WS_URL}...")
            async with websockets.connect(WS_URL) as ws:
                logger.info("Connected to WebSocket. Listening for commands...")
                async for message in ws:
                    event = json.loads(message)
                    if event.get("type") == "trigger_simulation_fault":
                        rack_id = event.get("rackId")
                        fault_type = event.get("faultType")
                        if rack_id in racks:
                            racks[rack_id].trigger_fault(fault_type)
                    elif event.get("type") == "workload_migration":
                        source_id = event.get("source")
                        target_ids = event.get("targets", [])
                        logger.warning(f"Workload Migration: Shifting load from {source_id} to {target_ids}")
                        if source_id in racks:
                            racks[source_id].migration_source_penalty = 35.0
                        for t_id in target_ids:
                            if t_id in racks:
                                racks[t_id].migration_target_bonus = 12.0
                    elif event.get("type") == "workload_migration_recover":
                        source_id = event.get("source")
                        logger.info(f"Workload Migration Recovered: Restoring load on {source_id}")
                        if source_id in racks:
                            racks[source_id].migration_source_penalty = 0.0
                        for r in racks.values():
                            r.migration_target_bonus = 0.0
        except (ImportError, Exception) as e:
            logger.debug(f"WebSocket listener offline or reconnecting: {e}")
            await asyncio.sleep(5)

async def main():
    logger.info(f"Initializing simulator with {NUM_RACKS} racks...")
    racks = {f"rack-{i:03d}": VirtualRack(f"rack-{i:03d}") for i in range(1, NUM_RACKS + 1)}

    # Start WebSocket control listener in background
    asyncio.create_task(ws_listener(racks))

    # Fast start: Populate initial statuses for all racks quickly
    logger.info("Pre-populating all racks on FastAPI...")
    for rack in racks.values():
        payload = rack.generate_payload()
        try:
            requests.post(API_URL, json=payload, timeout=2)
        except Exception:
            pass

    logger.info("Simulator running. Starting loop...")
    
    while True:
        curr_time = time.time()
        tasks = []
        
        for rack_id, rack in racks.items():
            # Tick physical simulation
            rack.tick(curr_time)
            
            # Check if it's time to report
            if curr_time - rack.last_reported >= rack.sampling_interval:
                rack.last_reported = curr_time
                payload = rack.generate_payload()
                
                # Send HTTP POST to FastAPI
                def send_post(p):
                    try:
                        res = requests.post(API_URL, json=p, timeout=1.5)
                        if res.status_code == 201:
                            logger.debug(f"Reported {p['rackId']} successfully.")
                    except Exception as e:
                        logger.error(f"Failed to send telemetry for {p['rackId']}: {e}")
                
                # Run send requests in thread pool to avoid blocking the tick loop
                loop = asyncio.get_event_loop()
                tasks.append(loop.run_in_executor(None, send_post, payload))
        
        if tasks:
            await asyncio.gather(*tasks)
            
        await asyncio.sleep(1)

if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        logger.info("Simulator stopped.")
