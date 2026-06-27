# 🧠 BRAIN.md

# EdgeCool AI
## Smart Data Center Rack Monitoring & Predictive Cooling using Fog Computing and AWS

---

# Project Vision

EdgeCool AI is an enterprise-grade Fog Computing platform that simulates a modern cloud data center.

The system monitors hundreds of virtual server racks using IoT sensors.

Instead of sending every sensor reading to the cloud, a Fog Node performs intelligent processing including:

- Data validation
- Data aggregation
- Event filtering
- Anomaly detection
- Predictive cooling
- Rack health scoring
- Local alert generation

Only meaningful information is transmitted to AWS, reducing bandwidth, latency, and cloud costs.

The project demonstrates a real-world Fog + Cloud architecture.

---

# Primary Goal

Build a scalable IoT monitoring platform using AWS Learner Lab services.

The solution should demonstrate:

✓ Edge Computing

✓ Fog Computing

✓ Cloud Computing

✓ Serverless Architecture

✓ Queue-based Processing

✓ Real-time Dashboard

✓ Predictive Analytics

---

# Target Users

- Data Center Operator
- Data Center Administrator
- Maintenance Engineer
- Cloud Infrastructure Manager

---

# Core Problem

Traditional monitoring systems send every sensor reading directly to the cloud.

Problems:

- High bandwidth
- Higher latency
- Higher AWS cost
- Slow response time
- Unnecessary cloud processing

Fog computing solves this by making decisions closer to the data source.

---

# Functional Requirements

## Virtual Sensors

Simulate 100–500 virtual server racks.

Each rack contains configurable sensors.

Sensors should generate data every 2–30 seconds.

Sensors:

- Rack Temperature
- Humidity
- CPU Usage
- Memory Usage
- Disk Usage
- Fan Speed
- Airflow
- Power Consumption
- Network Usage
- Vibration

---

# Fog Node Responsibilities

The Fog Node is the intelligence layer.

Responsibilities:

- Receive sensor data
- Validate payload
- Remove duplicate data
- Aggregate sensor readings
- Compress payload
- Detect anomalies
- Detect overheating
- Predict cooling requirements
- Calculate Rack Health Score
- Generate local alerts
- Cache data if cloud unavailable
- Forward processed data to AWS

---

# Cloud Responsibilities

Cloud stores and visualizes processed information.

Cloud Responsibilities:

- Receive processed events
- Store historical data
- Dashboard
- Long-term analytics
- Incident history
- Reports
- Alert history

---

# AWS Architecture

Use ONLY AWS Learner Lab supported services.

Services:

Amazon EC2
- Host Fog Node

Amazon SQS
- Queue

AWS Lambda
- Process Queue Messages

Amazon DynamoDB
- Sensor Database

Amazon S3
- Historical Reports
- Export CSV
- Logs

Amazon CloudWatch
- Monitoring
- Logs

Optional (If available)

API Gateway

---

# Architecture

Virtual Sensors

↓

Fog Node (FastAPI)

↓

Amazon SQS

↓

AWS Lambda

↓

DynamoDB

↓

React Dashboard

↓

CloudWatch

---

# Tech Stack

Backend

Python 3.12

FastAPI

Pydantic

Boto3

Frontend

React

Vite

TypeScript

Chart.js

TailwindCSS

Backend Database

Amazon DynamoDB

Cloud

AWS

DevOps

GitHub

GitHub Actions

Docker (Optional)

---

# Folder Structure

edgecool-ai/

backend/

fog-node/

sensor-simulator/

lambda/

frontend/

docs/

deployment/

README.md

BRAIN.md

---

# Backend Structure

backend/

models/

services/

routers/

utils/

config/

schemas/

main.py

---

# Frontend Structure

frontend/

components/

pages/

services/

hooks/

context/

assets/

utils/

types/

---

# Sensor Data Model

```json
{
  "rackId": "rack-001",
  "timestamp": "2026-07-20T10:15:00Z",
  "temperature": 29.8,
  "humidity": 44,
  "cpu": 67,
  "memory": 73,
  "disk": 81,
  "fan": 2500,
  "power": 590,
  "airflow": 17,
  "network": 310,
  "vibration": 0.2
}
```

---

# Rack Health Score

Score = 100

Deduct based on:

Temperature

CPU

Memory

Power

Fan Speed

Humidity

Disk

Vibration

Status

Healthy

Warning

Critical

Failure

---

# Predictive Cooling

Fog predicts overheating BEFORE threshold.

Example

Current Temp

33°C

CPU

95%

Prediction

39°C

Recommendation

Increase Fan Speed

---

# Dynamic Sampling

Healthy Rack

30 sec

Warning

10 sec

Critical

2 sec

---

# Event Filtering

Never send duplicate values.

Send only:

Temperature Change > 2°C

CPU Increase > 10%

Health Score Change

Critical Alerts

---

# Local Aggregation

Instead of

1000 readings

Send

Average

Minimum

Maximum

Standard Deviation

Health Score

---

# Anomaly Detection

Detect:

Sudden Temperature Spike

Fan Failure

Power Spike

Network Overload

Memory Leak

CPU Saturation

---

# Alert Types

INFO

WARNING

CRITICAL

EMERGENCY

---

# Incident Management

Automatically create incident when

Health Score < 40

or

Temperature > 40°C

or

Fan Failure

---

# Dashboard Pages

Dashboard

Live Monitoring

Rack Details

Heat Map

Rack Health

Alerts

Incident Manager

Historical Analytics

Energy Dashboard

Settings

---

# Dashboard Widgets

KPIs

Total Racks

Healthy

Warning

Critical

Offline

Average Temperature

Average CPU

Power Consumption

Bandwidth Saved

Cloud Cost Saved

---

# Charts

Temperature

CPU

Memory

Power

Humidity

Health Score

Alerts

Energy Usage

---

# Heat Map

Green

Healthy

Yellow

Warning

Red

Critical

Grey

Offline

---

# Search Features

Search Rack

Search Incident

Search Alert

Filter by Status

Filter by Zone

---

# Future AI Features

Predictive Maintenance

Failure Prediction

Cooling Optimization

Workload Migration Recommendation

Energy Optimization

Carbon Footprint Estimation

---

# REST API

POST

/api/sensors

Receive Sensor Data

GET

/api/racks

All Racks

GET

/api/racks/{id}

Rack Details

GET

/api/dashboard

Dashboard Summary

GET

/api/alerts

Alerts

GET

/api/incidents

Incidents

GET

/api/analytics

Historical Analytics

---

# Lambda Responsibilities

Read SQS

Validate

Store DynamoDB

Update Dashboard

Archive S3

---

# DynamoDB Tables

SensorData

RackStatus

Alerts

Incidents

Analytics

---

# Coding Standards

PEP8

SOLID Principles

Reusable Components

Dependency Injection

Repository Pattern where applicable

Type Hinting

Pydantic Validation

Logging

Error Handling

---

# Security

Validate Input

Sanitize Requests

IAM Roles

No Hardcoded Secrets

Environment Variables

---

# Performance Goals

100–500 Virtual Racks

10 Sensors per Rack

5000+ Readings per Minute

Dashboard Update <2 sec

API Response <500 ms

---

# Nice-to-Have Features

Dark Mode

Export CSV

Export PDF Report

Email Alerts (if supported)

Live Notifications

Role-Based Access

Docker Deployment

---

# Project Milestones

Milestone 1

Project Setup

Backend

Frontend

AWS

---

Milestone 2

Virtual Sensor Simulator

---

Milestone 3

Fog Node

Aggregation

Filtering

Validation

---

Milestone 4

SQS

Lambda

DynamoDB

---

Milestone 5

Dashboard

Charts

Heat Map

---

Milestone 6

Health Score

Predictive Cooling

Alerts

---

Milestone 7

Historical Analytics

Incident Management

Reports

---

Milestone 8

Testing

Documentation

Deployment

Presentation

---

# Definition of Done

✓ Sensors simulate data

✓ Fog processes locally

✓ SQS receives processed data

✓ Lambda stores data

✓ DynamoDB persists records

✓ Dashboard updates live

✓ Heat Map functional

✓ Alerts generated

✓ Health Score working

✓ Predictive Cooling working

✓ Historical reports available

✓ GitHub documented

✓ Ready for deployment

---

# Development Rules

Always write modular code.

Never duplicate business logic.

Prefer reusable services.

Keep frontend and backend independent.

Use environment variables.

Every API should return proper status codes.

Use async where appropriate.

Write readable code.

Document every module.

Follow enterprise-level architecture.

Prioritize scalability and maintainability over shortcuts.

This project should resemble a production-ready cloud monitoring platform rather than a simple academic prototype.