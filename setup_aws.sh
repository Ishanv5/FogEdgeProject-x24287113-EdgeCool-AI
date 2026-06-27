#!/usr/bin/env bash

# Exit immediately if a command exits with a non-zero status
set -e

echo "=========================================================="
echo "      EdgeCool AI - AWS Cloud Infrastructure Setup Script"
echo "=========================================================="

# 1. Check if AWS CLI is installed
if ! command -v aws &> /dev/null; then
    echo "✗ Error: AWS CLI is not installed. Please install it first."
    echo "  Visit: https://aws.amazon.com/cli/"
    exit 1
fi
echo "✓ AWS CLI detected."

# 2. Check if AWS session is active
echo "Verifying AWS credentials..."
if ! caller_identity=$(aws sts get-caller-identity --query "Account" --output text 2>/dev/null); then
    echo "✗ Error: Failed to authenticate with AWS. Please configure your credentials."
    echo "  Run 'aws configure' or copy fresh credentials from your AWS Learner Lab session."
    exit 1
fi
echo "✓ Authenticated with AWS Account: $caller_identity"

# Fetch default region
REGION=$(aws configure get region)
if [ -z "$REGION" ]; then
    REGION="us-east-1"
fi
echo "Using AWS Region: $REGION"

# 3. Create SQS Queue
echo -e "\n1. Creating Amazon SQS Queue..."
QUEUE_NAME="EdgeCoolTelemetryQueue"
QUEUE_URL=$(aws sqs create-queue --queue-name "$QUEUE_NAME" --query "QueueUrl" --output text)
echo "✓ SQS Queue created successfully."
echo "  URL: $QUEUE_URL"

# 4. Create S3 Bucket
echo -e "\n2. Creating Amazon S3 Bucket..."
# Generate unique bucket name using account ID and a random string
RANDOM_SUFIX=$(head /dev/urandom | tr -dc a-z0-9 | head -c 6 || echo "node")
BUCKET_NAME="edgecool-telemetry-archive-${caller_identity}-${RANDOM_SUFIX}"

# S3 create bucket command differs if region is us-east-1
if [ "$REGION" = "us-east-1" ]; then
    aws s3api create-bucket --bucket "$BUCKET_NAME" --region "$REGION" > /dev/null
else
    aws s3api create-bucket --bucket "$BUCKET_NAME" --region "$REGION" --create-bucket-configuration LocationConstraint="$REGION" > /dev/null
fi
echo "✓ S3 Bucket created successfully."
echo "  Bucket Name: $BUCKET_NAME"

# 5. Create DynamoDB Tables
echo -e "\n3. Creating Amazon DynamoDB Tables..."

# Table 1: SensorData
echo "Creating table 'SensorData'..."
aws dynamodb create-table \
    --table-name SensorData \
    --attribute-definitions AttributeName=rackId,AttributeType=S AttributeName=timestamp,AttributeType=S \
    --key-schema AttributeName=rackId,KeyType=HASH AttributeName=timestamp,KeyType=RANGE \
    --billing-mode PAY_PER_REQUEST \
    > /dev/null

# Table 2: RackStatus
echo "Creating table 'RackStatus'..."
aws dynamodb create-table \
    --table-name RackStatus \
    --attribute-definitions AttributeName=rackId,AttributeType=S \
    --key-schema AttributeName=rackId,KeyType=HASH \
    --billing-mode PAY_PER_REQUEST \
    > /dev/null

# Table 3: Alerts
echo "Creating table 'Alerts'..."
aws dynamodb create-table \
    --table-name Alerts \
    --attribute-definitions AttributeName=rackId,AttributeType=S AttributeName=timestamp,AttributeType=S \
    --key-schema AttributeName=rackId,KeyType=HASH AttributeName=timestamp,KeyType=RANGE \
    --billing-mode PAY_PER_REQUEST \
    > /dev/null

# Table 4: Incidents
echo "Creating table 'Incidents'..."
aws dynamodb create-table \
    --table-name Incidents \
    --attribute-definitions AttributeName=incidentId,AttributeType=S \
    --key-schema AttributeName=incidentId,KeyType=HASH \
    --billing-mode PAY_PER_REQUEST \
    > /dev/null

echo "✓ All DynamoDB Tables initialized."
echo "  Note: Table provisioning runs asynchronously on AWS and takes 10-20 seconds to be fully ACTIVE."

# 6. Generate local .env template
echo -e "\n=========================================================="
echo "🎉 AWS Setup Completed Successfully!"
echo "=========================================================="
echo -e "\nCopy and paste the variables below into your 'backend/.env' file:"
echo "----------------------------------------------------------"
echo "AWS_REGION=$REGION"
echo "AWS_SQS_QUEUE_URL=$QUEUE_URL"
echo "S3_BUCKET_NAME=$BUCKET_NAME"
echo "----------------------------------------------------------"
echo "Remember to append your AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, and AWS_SESSION_TOKEN"
echo "from your AWS Lab Details screen to complete the integration."
echo "=========================================================="
