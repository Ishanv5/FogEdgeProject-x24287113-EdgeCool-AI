export interface SensorReading {
  rackId: string;
  timestamp: string;
  temperature: number;
  humidity: number;
  cpu: number;
  memory: number;
  disk: number;
  fan: number;
  power: number;
  airflow: number;
  network: number;
  vibration: number;
}

export interface Alert {
  rackId: string;
  timestamp: string;
  level: 'INFO' | 'WARNING' | 'CRITICAL' | 'EMERGENCY';
  metric: string;
  message: string;
  value: number;
}

export interface Incident {
  id: string;
  rackId: string;
  timestamp: string;
  metric: string;
  triggerValue: number;
  status: 'ACTIVE' | 'ACKNOWLEDGED' | 'RESOLVED';
  severity: 'WARNING' | 'CRITICAL' | 'EMERGENCY';
  description: string;
}

export interface PredictiveCoolingRecommendation {
  predictedTemp: number;
  currentTemp: number;
  recommendation: string;
  urgency: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH';
}

export interface AggregatedMetrics {
  avg: number;
  min: number;
  max: number;
  std_dev: number;
}

export interface FogProcessedEvent {
  rackId: string;
  timestamp: string;
  healthScore: number;
  status: 'Healthy' | 'Warning' | 'Critical' | 'Failure';
  metrics: { [key: string]: number };
  aggregates: { [key: string]: AggregatedMetrics };
  prediction?: PredictiveCoolingRecommendation;
  alerts: Alert[];
  dynamicSamplingInterval: number;
  isSignificant: boolean;
}

export interface DashboardSummary {
  totalRacks: number;
  healthy: number;
  warning: number;
  critical: number;
  failure: number;
  avgTemp: number;
  avgCpu: number;
  totalPower: number;
  bandwidthSavedPct: number;
  bandwidthSavedKb: number;
  cloudCostSaved: number;
  activeIncidents: number;
  offlineCacheCount: number;
  mockMode: boolean;
}

export interface AnalyticsData {
  labels: string[];
  datasets: {
    temperature: number[];
    cpu: number[];
    power: number[];
    efficiency: number[];
  };
}
