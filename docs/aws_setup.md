# AWS Setup Guide - EdgeCool AI

This document provides step-by-step instructions to configure the cloud architecture for EdgeCool AI using **AWS Learner Lab** services.

---

## 1. Amazon SQS Queue Configuration

Amazon SQS decouples the local Fog Node from the cloud storage backend.

1. Open the **AWS Management Console**.
2. Search for and select **Simple Queue Service (SQS)**.
3. Click **Create Queue**.
4. Configure the following:
   - **Type**: Standard
   - **Name**: `EdgeCoolTelemetryQueue`
   - **Visibility timeout**: `30 seconds`
   - **Message retention period**: `4 days`
5. Keep other settings at their default and click **Create Queue**.
6. Copy the **URL** of the created queue (e.g., `https://sqs.us-east-1.amazonaws.com/123456789012/EdgeCoolTelemetryQueue`). You will need this for your local `.env` configuration.

---

## 2. Amazon DynamoDB Tables Setup

We will create four tables to partition historical records, status updates, warnings, and active incidents.

### Table 1: `SensorData` (Historical Time-Series)
- **Table name**: `SensorData`
- **Partition key**: `rackId` (String)
- **Sort key**: `timestamp` (String)
- **Table class**: DynamoDB Standard
- **Capacity mode**: On-Demand (or Provisioned with 1 RCU / 1 WCU to stay in free tier limits)

### Table 2: `RackStatus` (Latest Cache)
- **Table name**: `RackStatus`
- **Partition key**: `rackId` (String)
- **Sort key**: None

### Table 3: `Alerts` (Anomaly Event Logs)
- **Table name**: `Alerts`
- **Partition key**: `rackId` (String)
- **Sort key**: `timestamp` (String)

### Table 4: `Incidents` (Operational Action Items)
- **Table name**: `Incidents`
- **Partition key**: `incidentId` (String)
- **Sort key**: None

*To create each table:*
1. Navigate to **DynamoDB** in the AWS console.
2. Click **Create table**.
3. Input the table name and partition/sort key names exactly as specified above.
4. Click **Create**.

---

## 3. Amazon S3 Bucket Creation

The S3 bucket archives telemetry data batches for long-term analytics and reports.

1. Navigate to **S3** in the AWS console.
2. Click **Create bucket**.
3. Configure the following:
   - **Bucket name**: Choose a globally unique name (e.g., `edgecool-telemetry-archive-YOURNAME`).
   - **Region**: Keep it matching your SQS queue (typically `us-east-1` for Learner Lab).
4. Click **Create bucket**.
5. Note the bucket name for your Lambda environment variables.

---

## 4. AWS Lambda Function Deployment

The Lambda function consumes SQS events and persists them to DynamoDB and S3.

1. Navigate to **AWS Lambda**.
2. Click **Create function**.
3. Configure the following:
   - **Author from scratch**
   - **Function name**: `EdgeCoolTelemetryHandler`
   - **Runtime**: `Python 3.12`
   - **Architecture**: `x86_64`
   - **Permissions**: Under "Change default execution role", select **Use an existing role** and choose **`LabRole`** (this is the pre-created role in AWS Learner Labs with full access permissions for classroom resources).
4. Click **Create function**.
5. Replace the default function code with the contents of the local file [lambda_function.py](file:///Users/ishanbhadreshvaghela/Desktop/Ishan Projects/Fog_Edge Project/lambda/lambda_function.py).
6. Click **Deploy**.

### Configure Lambda Triggers:
1. In the Lambda function design dashboard, click **Add trigger**.
2. Choose **SQS**.
3. Select your queue: `EdgeCoolTelemetryQueue`.
4. Keep the **Batch size** at `10` (or adjust as needed) and click **Add**.

### Configure Lambda Environment Variables:
1. Go to the **Configuration** tab of your Lambda function.
2. Click **Environment variables** on the left menu, then click **Edit**.
3. Add the following variables:
   - `S3_BUCKET_NAME` = your S3 bucket name (e.g., `edgecool-telemetry-archive-YOURNAME`)
   - `TABLE_SENSOR_DATA` = `SensorData`
   - `TABLE_RACK_STATUS` = `RackStatus`
   - `TABLE_ALERTS` = `Alerts`
   - `TABLE_INCIDENTS` = `Incidents`
4. Click **Save**.

---

## 5. Local Credentials Setup

To connect your local FastAPI Fog Node to SQS, you must provide AWS credentials.

1. In your **AWS Learner Lab** console, click on **AWS Details**.
2. Click **Show** next to AWS CLI credentials and copy the credentials block, which looks like this:
   ```ini
   [default]
   aws_access_key_id=ASIA...
   aws_secret_access_key=...
   aws_session_token=IQoJb3JpZ2luX2Vj...
   ```
3. Paste these credentials into a file named `.env` in the root of the `backend/` folder:
   ```env
   AWS_ACCESS_KEY_ID=ASIA...
   AWS_SECRET_ACCESS_KEY=...
   AWS_SESSION_TOKEN=IQoJb3JpZ2luX2Vj...
   AWS_REGION=us-east-1
   AWS_SQS_QUEUE_URL=https://sqs.us-east-1.amazonaws.com/...
   ```

*Note: In AWS Learner Labs, session credentials expire after 4 hours. If the Fog Node stops sending data to SQS, simply retrieve a new set of credentials from the console and update your `.env` file.*
