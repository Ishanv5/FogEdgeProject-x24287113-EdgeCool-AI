import os
import json
import logging
from datetime import datetime
import boto3
from botocore.exceptions import ClientError

# Setup Logger
logger = logging.getLogger()
logger.setLevel(logging.INFO)

# AWS SDK clients
dynamodb = boto3.resource("dynamodb")
s3 = boto3.client("s3")

# Environment Variables
S3_BUCKET_NAME = os.environ.get("S3_BUCKET_NAME", "edgecool-reports-bucket")
TABLE_SENSOR_DATA = os.environ.get("TABLE_SENSOR_DATA", "SensorData")
TABLE_RACK_STATUS = os.environ.get("TABLE_RACK_STATUS", "RackStatus")
TABLE_ALERTS = os.environ.get("TABLE_ALERTS", "Alerts")
TABLE_INCIDENTS = os.environ.get("TABLE_INCIDENTS", "Incidents")

def lambda_handler(event, context):
    """
    AWS Lambda handler triggered by Amazon SQS.
    Processes telemetry events forwarded by local Fog Nodes, updates DynamoDB, and archives logs to S3.
    """
    logger.info(f"Received SQS event with {len(event['Records'])} records.")
    
    processed_records = []
    
    for record in event["Records"]:
        message_id = record["messageId"]
        body_str = record["body"]
        
        try:
            event_data = json.loads(body_str)
            rack_id = event_data.get("rackId")
            timestamp = event_data.get("timestamp")
            
            if not rack_id or not timestamp:
                logger.error(f"Skipping invalid record {message_id}: missing rackId or timestamp.")
                continue
                
            logger.info(f"Processing telemetry from SQS message {message_id} for rack {rack_id} at {timestamp}")
            
            # 1. Update Current Rack Status Table
            update_rack_status(event_data)
            
            # 2. Write to Time-Series SensorData Table
            save_sensor_data(event_data)
            
            # 3. Save Alerts if any exist
            save_alerts(event_data)
            
            # 4. Handle Incidents (if Health Score is critical or Overheating is present)
            check_and_trigger_incident(event_data)
            
            processed_records.append(event_data)
            
        except json.JSONDecodeError as e:
            logger.error(f"Failed to decode JSON for SQS record {message_id}: {e}")
        except Exception as e:
            logger.error(f"Error processing record {message_id}: {e}")
            
    # 5. Archive processed batch to Amazon S3
    if processed_records:
        archive_to_s3(processed_records)
        
    return {
        "statusCode": 200,
        "body": json.dumps(f"Successfully processed {len(processed_records)} records.")
    }

def update_rack_status(event_data):
    """
    Overwrites the current state for the specific rack in DynamoDB.
    """
    try:
        table = dynamodb.Table(TABLE_RACK_STATUS)
        table.put_item(
            Item={
                "rackId": event_data["rackId"],
                "lastUpdated": event_data["timestamp"],
                "healthScore": str(event_data["healthScore"]),
                "status": event_data["status"],
                "metrics": event_data["metrics"],
                "prediction": event_data.get("prediction"),
                "dynamicSamplingInterval": event_data["dynamicSamplingInterval"]
            }
        )
        logger.info(f"Updated current status for rack {event_data['rackId']} in DynamoDB.")
    except ClientError as e:
        logger.error(f"DynamoDB RackStatus PutItem failed: {e.response['Error']['Message']}")

def save_sensor_data(event_data):
    """
    Saves historical log of processed event to SensorData table (time-series).
    """
    try:
        table = dynamodb.Table(TABLE_SENSOR_DATA)
        table.put_item(
            Item={
                "rackId": event_data["rackId"],
                "timestamp": event_data["timestamp"],
                "healthScore": str(event_data["healthScore"]),
                "status": event_data["status"],
                "metrics": event_data["metrics"],
                "aggregates": event_data["aggregates"]
            }
        )
        logger.info(f"Saved sensor data time-series point for rack {event_data['rackId']}.")
    except ClientError as e:
        logger.error(f"DynamoDB SensorData PutItem failed: {e.response['Error']['Message']}")

def save_alerts(event_data):
    """
    Persists alerts into the Alerts table.
    """
    alerts = event_data.get("alerts", [])
    if not alerts:
        return
        
    try:
        table = dynamodb.Table(TABLE_ALERTS)
        with table.batch_writer() as batch:
            for alert in alerts:
                # Add alert to table
                batch.put_item(
                    Item={
                        "rackId": alert["rackId"],
                        "timestamp": alert["timestamp"],
                        "level": alert["level"],
                        "metric": alert["metric"],
                        "message": alert["message"],
                        "value": str(alert["value"])
                    }
                )
        logger.info(f"Saved {len(alerts)} alerts for rack {event_data['rackId']} in DynamoDB.")
    except ClientError as e:
        logger.error(f"DynamoDB Alerts batch write failed: {e.response['Error']['Message']}")

def check_and_trigger_incident(event_data):
    """
    Trigger alerts and incident logs if health score is critically low (<40)
    or temperature exceeds thresholds.
    """
    health = event_data["healthScore"]
    temp = event_data["metrics"].get("temperature", 0.0)
    fan = event_data["metrics"].get("fan", 1200.0)
    
    # Conditions to open an incident
    needs_incident = health < 40.0 or temp > 40.0 or fan < 300.0
    if not needs_incident:
        return
        
    try:
        table = dynamodb.Table(TABLE_INCIDENTS)
        incident_id = f"inc-{event_data['rackId']}-{event_data['timestamp'][:13]}" # hourly partition key
        
        # Check if incident already exists
        response = table.get_item(Key={"incidentId": incident_id})
        if "Item" in response:
            logger.info(f"Incident {incident_id} already exists. Skipping creation.")
            return

        table.put_item(
            Item={
                "incidentId": incident_id,
                "rackId": event_data["rackId"],
                "timestamp": event_data["timestamp"],
                "status": "ACTIVE",
                "severity": "CRITICAL" if health < 40.0 else "EMERGENCY",
                "description": f"Incident triggered. Health: {health}. Temp: {temp}°C. Fan: {fan} RPM."
            }
        )
        logger.warning(f"Created Incident record {incident_id} in DynamoDB.")
    except ClientError as e:
        logger.error(f"DynamoDB Incidents PutItem failed: {e.response['Error']['Message']}")

def archive_to_s3(records):
    """
    Archives telemetry records to S3 bucket grouped by date.
    """
    now = datetime.utcnow()
    date_str = now.strftime("%Y-%m-%d")
    timestamp_str = now.strftime("%H%M%S-%f")
    
    s3_key = f"archive/{date_str}/telemetry_batch_{timestamp_str}.json"
    
    try:
        s3.put_object(
            Bucket=S3_BUCKET_NAME,
            Key=s3_key,
            Body=json.dumps(records, indent=2),
            ContentType="application/json"
        )
        logger.info(f"Archived {len(records)} records to S3 at s3://{S3_BUCKET_NAME}/{s3_key}")
    except ClientError as e:
        logger.error(f"Failed to archive records to S3: {e.response['Error']['Message']}")
