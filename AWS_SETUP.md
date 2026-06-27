# AWS Infrastructure Setup & Deployment Guide - EdgeCool AI

This guide explains how to set up the AWS resources and deploy the EdgeCool AI application to AWS Elastic Beanstalk with GitHub Actions CI/CD.

---

## 🏗️ Architecture Diagram

```text
Local Simulator ---> Fog Node (FastAPI) ---> Amazon SQS
                                                  | (SQS Trigger)
                                                  v
React Dashboard <--- FastAPI Router <--- AWS Lambda ---> DynamoDB (Storage)
                                                  |
                                                  v
                                             Amazon S3 (Archive)
```

---

## ⚡ Option A: Automated Setup (Recommended)

If you have the **AWS CLI** installed and configured, you can automatically provision SQS, S3, and all four DynamoDB tables with a single script:

1. Obtain CLI credentials from your AWS Learner Lab's **AWS Details** screen.
2. Ensure your AWS credentials are added to `~/.aws/credentials` or export them to your shell:
   ```bash
   export AWS_ACCESS_KEY_ID="ASIA..."
   export AWS_SECRET_ACCESS_KEY="..."
   export AWS_SESSION_TOKEN="IQoJ..."
   ```
3. Run the setup script in the project root:
   ```bash
   ./setup_aws.sh
   ```
4. The script will automatically provision SQS, S3, and the DynamoDB tables, outputting a block of configuration variables.
5. Copy those variables into `backend/.env` to configure your local Fog Node.

---

## 🛠️ Option B: Manual Setup Step-by-Step

If you prefer to configure the resources manually in the **AWS Console**, follow these steps:

### 1. Amazon SQS Queue Configuration
Amazon SQS acts as the buffer queue receiving significant events from the local Fog Node.
1. Open the **AWS Console** and search for **SQS**.
2. Click **Create Queue**.
3. Choose **Standard** queue type.
4. Set Name: `EdgeCoolTelemetryQueue`.
5. Keep all other parameters at default and click **Create Queue**.
6. Copy the **Queue URL** (e.g., `https://sqs.us-east-1.amazonaws.com/123456789012/EdgeCoolTelemetryQueue`).

### 2. Amazon DynamoDB Tables
Create four DynamoDB tables using **On-Demand** billing:
*   **Table 1: `SensorData`** (Historical logs)
    *   Partition Key: `rackId` (String)
    *   Sort Key: `timestamp` (String)
*   **Table 2: `RackStatus`** (Latest cache)
    *   Partition Key: `rackId` (String)
    *   Sort Key: None
*   **Table 3: `Alerts`** (Generated warnings)
    *   Partition Key: `rackId` (String)
    *   Sort Key: `timestamp` (String)
*   **Table 4: `Incidents`** (Active failures)
    *   Partition Key: `incidentId` (String)
    *   Sort Key: None

### 3. Amazon S3 Bucket
1. Search S3 in the AWS console and click **Create bucket**.
2. Set a globally unique name: e.g., `edgecool-telemetry-archive-yourname`.
3. Keep Region matching your SQS Queue (typically `us-east-1`).
4. Click **Create bucket**.

### 4. AWS Lambda Function
The Lambda function reads messages from SQS, parses them, updates DynamoDB, and saves logs to S3.
1. Go to **AWS Lambda** and click **Create function**.
2. Set Function name: `EdgeCoolTelemetryHandler`.
3. Set Runtime: `Python 3.12`.
4. Under Permissions, select **Use an existing role** and choose **`LabRole`** (pre-created role in Learner Labs with S3, DynamoDB, SQS, and CloudWatch access).
5. Click **Create**.
6. Copy the code from `lambda/lambda_function.py` and paste it into the editor. Click **Deploy**.
7. In the **Configuration** tab:
    *   Go to **Environment variables** and add:
        *   `S3_BUCKET_NAME` = `edgecool-telemetry-archive-yourname`
        *   `TABLE_SENSOR_DATA` = `SensorData`
        *   `TABLE_RACK_STATUS` = `RackStatus`
        *   `TABLE_ALERTS` = `Alerts`
        *   `TABLE_INCIDENTS` = `Incidents`
8. In the **Function overview** dashboard:
    *   Click **Add trigger**.
    *   Select **SQS** as source, choose `EdgeCoolTelemetryQueue`, set Batch size to `10`, and click **Add**.

---

## 🚀 Deploying to AWS Elastic Beanstalk (Single Host)

FastAPI is configured to serve the compiled static React frontend assets in production. This allows deploying the whole stack on a single Elastic Beanstalk instance.

### 1. Create Beanstalk Application & Environment
1. Go to **AWS Elastic Beanstalk** and click **Create application**.
2. Set Application name: `EdgeCool-AI`.
3. Set Platform: **Python**.
4. Set Platform Branch: **Python 3.12 running on 64bit Amazon Linux 2023** (or latest).
5. Select "Create environment" and name it `EdgeCoolAI-env`.
6. Go to the environment **Configuration** page > **Updates, monitoring, and logging** > **Edit** environmental properties. Add:
    *   `AWS_REGION` = `us-east-1`
    *   `AWS_SQS_QUEUE_URL` = Your SQS Queue URL
    *   `S3_BUCKET_NAME` = Your S3 Bucket name
    *   `TABLE_SENSOR_DATA` = `SensorData`
    *   `TABLE_RACK_STATUS` = `RackStatus`
    *   `TABLE_ALERTS` = `Alerts`
    *   `TABLE_INCIDENTS` = `Incidents`

### 2. Configure CI/CD GitHub Actions
1. Go to your GitHub repository > **Settings** > **Secrets and variables** > **Actions**.
2. Add the following Repository Secrets:
    *   `AWS_ACCESS_KEY_ID`: Your AWS access key.
    *   `AWS_SECRET_ACCESS_KEY`: Your AWS secret access key.
    *   `AWS_SESSION_TOKEN`: Your AWS session token (required for Learner Labs).
3. Push your repository to the `main` branch:
   ```bash
   git add .
   git commit -m "Configure deployment"
   git push origin main
   ```

GitHub Actions will automatically trigger, build the frontend React app, copy static assets into the FastAPI folder, run verification checks, zip the code package, and deploy it directly to Elastic Beanstalk!
