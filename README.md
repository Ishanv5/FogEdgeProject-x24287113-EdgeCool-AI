# EdgeCool AI: Fog-Computing & AWS Data Center Rack Monitoring

EdgeCool AI is an enterprise-grade simulated Fog Computing platform. It demonstrates a high-performance architecture monitoring 100 virtual server racks locally, performing advanced edge computation (data validation, filtering, compression, health scoring, and predictive cooling recommendations), and transferring significant telemetry up to AWS services (SQS, Lambda, DynamoDB, S3).

The frontend is a premium dark-themed React dashboard displaying real-time metrics, heatmaps, active incident logs, AI cooling recommendations, and bandwidth/cost-saving KPIs.

---

## Key Features

- 🖥️ **100+ Server Rack Simulator**: Thermodynamics simulation representing CPU usage, fan failure, and rack overheating.
- 🌫️ **Fog Node (FastAPI)**: Local processing node that aggregates, filters, and analyzes telemetry before uploading to the cloud.
- 🤖 **Edge-AI Machine Learning**: Temperature forecasting uses an in-memory **Least-Squares Linear Regression** model to extrapolate temperature trends in 60s intervals.
- 👥 **Multi-Role Support (RBAC)**: Interactive role selector in the dashboard header:
  - *Data Center Operator*: Read-only view of dashboard maps and logs.
  - *Maintenance Engineer*: Can resolve incidents and reset faulty server racks.
  - *Administrator*: Full access to inject CPU spikes, fan failures, and HVAC blockages.
  - *Infrastructure Manager*: Focused read-only view of analytics and cloud bandwidth savings.
- ⚡ **Dynamic Sampling**: Automatically decreases polling rates on healthy nodes (20s) and ramps up to 2s intervals during emergencies.
- ⚙️ **Automated AWS Resource setup**: Provision SQS, S3, and four DynamoDB tables with a single command using the custom `setup_aws.sh` CLI utility.
- 🔌 **Graceful Offline Mock Mode**: Runs out-of-the-box in fully simulated mode without requiring any active AWS credentials.

---

## Directory Structure

```text
edgecool-ai/
├── backend/                 # FastAPI server & Fog logic
│   ├── services/
│   │   ├── aws_client.py     # SQS publisher & local cache recovery
│   │   └── fog_processor.py  # Health scoring & linear regression prediction engine
│   ├── main.py              # REST API & WebSockets hub
│   └── schemas.py           # Pydantic schemas
├── frontend/                # Vite + React + TS dashboard
│   ├── src/
│   │   ├── App.tsx          # Real-time dashboard view, charts, and role selector
│   │   ├── index.css        # Neon dark theme stylesheet
│   │   └── types.ts         # TypeScript models
│   └── index.html
├── lambda/                  # AWS Lambda function source code
│   └── lambda_function.py   # SQS consumer & DynamoDB/S3 persistent engine
├── docs/
│   └── aws_setup.md         # Step-by-step manual AWS services creation guide
├── setup_aws.sh             # Automated AWS CLI resource creation script
├── sensor_simulator.py      # Virtual Server Room Simulator
└── README.md
```

---

## Getting Started (Local Mock Mode)

No AWS account is needed to run locally! The Fog Node automatically detects if AWS credentials are empty and operates in **Mock Mode**, writing SQS queue events locally and allowing full dashboard interactivity.

### Step 1: Start the Backend (Fog Node)

1. Navigate to the `backend` directory and set up a virtual environment:
   ```bash
   cd backend
   python -m venv venv
   source venv/bin/activate  # On Windows use: venv\Scripts\activate
   ```
2. Install dependencies:
   ```bash
   pip install fastapi uvicorn pydantic requests websockets boto3
   ```
3. Run the FastAPI server:
   ```bash
   uvicorn main:app --reload --port 8000
   ```

The backend API will be available at `http://localhost:8000`. You can inspect the OpenAPI documentation at `http://localhost:8000/docs`.

### Step 2: Start the Sensor Simulator

1. Open a new terminal window, navigate to the workspace root, and activate the virtual environment:
   ```bash
   source venv/bin/activate
   ```
2. Run the simulator script:
   ```bash
   python sensor_simulator.py
   ```

The simulator will populate 100 virtual server racks and start streaming telemetry to your Fog Node in the background.

### Step 3: Start the React Dashboard Frontend

1. Open a third terminal window and navigate to the `frontend` folder:
   ```bash
   cd frontend
   ```
2. Install the packages:
   ```bash
   npm install
   ```
3. Run the development server:
   ```bash
   npm run dev
   ```
4. Open the URL printed in the terminal (usually `http://localhost:5173`) in your browser.

---

## Operating the System & Role Access

1. **Change User Roles**: Toggle between Operator, Engineer, Administrator, and Infrastructure Manager roles using the select dropdown in the dashboard header.
2. **Dashboard Overview**: Check your live averages, healthy/warning counts, and calculated SQS bandwidth and cost savings.
3. **Trigger Faults**: Select the **Administrator** role. Go to the **Fault Injector** tab, choose a rack ID, and trigger a **Fan Failure** or **HVAC Blockage**. Watch the grid turn red, see the health drop, and inspect the incident log.
4. **Predictive Cooling AI**: In **Rack Grid**, click on the warning/critical rack. The dashboard will show the **Local Least-Squares Regression** prediction indicating how hot the rack will become in 60s and list automated mitigation suggestions.
5. **Incident Console**: Change to **Maintenance Engineer** or **Administrator** to Acknowledge or Resolve incidents. Notice that Operators and Managers cannot click these buttons.

---

## Connecting to AWS Cloud (Automated Script)

Instead of setting up SQS, S3, and DynamoDB manually, you can automate resource setup using the AWS CLI:

1. Obtain CLI credentials from your AWS Learner Lab's **AWS Details** screen.
2. Configure your local CLI context by copying the credentials block into `~/.aws/credentials` or running `aws configure`.
3. In the root of the project, run:
   ```bash
   ./setup_aws.sh
   ```
4. The script will automatically provision SQS, S3, and the DynamoDB tables, outputting a block of configuration variables.
5. Copy those variables into `backend/.env` along with your AWS access keys.
6. Restart your FastAPI backend server. It will automatically connect to AWS and stream telemetry!

---

## Deploying to AWS Elastic Beanstalk with CI/CD

The application is fully configured to compile the React frontend, package the source files, and deploy to AWS Elastic Beanstalk on every push to the `main` branch.

### 1. Pre-requisites in AWS Console
1. Navigate to **Elastic Beanstalk**.
2. Click **Create Application**.
3. Configure:
   - **Application name**: `EdgeCool-AI`
   - **Platform**: `Python`
   - **Platform branch**: `Python 3.12 running on 64bit Amazon Linux 2023` (or latest Python 3.x)
4. Create an environment named `EdgeCoolAI-env` inside the application.
5. In your environment **Configuration** page, go to **Updates, monitoring, and logging** and add the required environment variables:
   - `AWS_REGION` = `us-east-1`
   - `AWS_SQS_QUEUE_URL` = Your SQS Queue URL
   - `S3_BUCKET_NAME` = Your S3 Bucket Name
   - `TABLE_SENSOR_DATA` = `SensorData`
   - `TABLE_RACK_STATUS` = `RackStatus`
   - `TABLE_ALERTS` = `Alerts`
   - `TABLE_INCIDENTS` = `Incidents`

### 2. Configure GitHub Repository Secrets
Under your GitHub repository settings, go to **Settings** > **Secrets and variables** > **Actions** and add:
- `AWS_ACCESS_KEY_ID`: Your AWS access key
- `AWS_SECRET_ACCESS_KEY`: Your AWS secret access key
- `AWS_SESSION_TOKEN`: Your AWS session token (highly critical for Learner Lab environments)

### 3. Deploy
Push the codebase to the `main` branch of your GitHub repository. The `.github/workflows/deploy.yml` pipeline will trigger automatically, run verification tests, build static assets, compile the package, and deploy the entire stack to Elastic Beanstalk!

