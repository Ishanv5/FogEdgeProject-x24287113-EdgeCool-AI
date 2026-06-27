from pydantic import BaseModel, Field
from typing import Optional, List, Dict
from datetime import datetime

class SensorReading(BaseModel):
    rackId: str = Field(..., example="rack-001")
    timestamp: str = Field(..., example="2026-07-20T10:15:00Z")
    temperature: float = Field(..., description="Rack temperature in Celsius")
    humidity: float = Field(..., description="Humidity percentage")
    cpu: float = Field(..., description="CPU utilization percentage")
    memory: float = Field(..., description="Memory utilization percentage")
    disk: float = Field(..., description="Disk utilization percentage")
    fan: float = Field(..., description="Fan speed in RPM")
    power: float = Field(..., description="Power usage in Watts")
    airflow: float = Field(..., description="Airflow velocity in CFM")
    network: float = Field(..., description="Network throughput in Mbps")
    vibration: float = Field(..., description="Vibration frequency in Gs")

class Alert(BaseModel):
    rackId: str
    timestamp: str
    level: str  # INFO, WARNING, CRITICAL, EMERGENCY
    metric: str  # e.g., "temperature", "fan", "cpu"
    message: str
    value: float

class Incident(BaseModel):
    id: str
    rackId: str
    timestamp: str
    metric: str
    triggerValue: float
    status: str  # ACTIVE, ACKNOWLEDGED, RESOLVED
    severity: str  # WARNING, CRITICAL, EMERGENCY
    description: str

class PredictiveCoolingRecommendation(BaseModel):
    predictedTemp: float
    currentTemp: float
    recommendation: str  # e.g., "Increase fan speed by 500 RPM", "Migrate CPU workloads"
    urgency: str  # NONE, LOW, MEDIUM, HIGH

class AggregatedMetrics(BaseModel):
    avg: float
    min: float
    max: float
    std_dev: float

class FogProcessedEvent(BaseModel):
    rackId: str
    timestamp: str
    healthScore: float
    status: str  # Healthy, Warning, Critical, Failure
    metrics: Dict[str, float]
    aggregates: Dict[str, AggregatedMetrics]
    prediction: Optional[PredictiveCoolingRecommendation] = None
    alerts: List[Alert] = []
    dynamicSamplingInterval: int  # in seconds
    isSignificant: bool = False  # True if it bypassed filtering rules to be sent to SQS
