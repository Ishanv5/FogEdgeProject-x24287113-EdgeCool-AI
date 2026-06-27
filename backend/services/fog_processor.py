import math
import logging
from typing import Dict, List, Tuple, Optional
from datetime import datetime, timezone
from backend.schemas import SensorReading, FogProcessedEvent, Alert, Incident, PredictiveCoolingRecommendation, AggregatedMetrics
from backend.services.ai_models import AnomalyDetector

logger = logging.getLogger("edgecool.processor")

class FogProcessor:
    def __init__(self):
        # Maps rackId to a list of historical SensorReading objects (sliding window)
        self.history: Dict[str, List[SensorReading]] = {}
        # Maps rackId to the last FogProcessedEvent that was marked as significant (sent to AWS)
        self.last_sent_event: Dict[str, FogProcessedEvent] = {}
        # Max history window size (e.g., last 30 readings)
        self.window_size = 30
        self.anomaly_detector = AnomalyDetector()

    def process_reading(self, reading: SensorReading) -> FogProcessedEvent:
        rack_id = reading.rackId
        
        # 1. Update history
        if rack_id not in self.history:
            self.history[rack_id] = []
        self.history[rack_id].append(reading)
        if len(self.history[rack_id]) > self.window_size:
            self.history[rack_id].pop(0)

        # 2. Calculate Health Score and Status
        health_score, status = self._calculate_health(reading)

        # 3. Check for AI Multivariate Anomaly
        is_ai_anomaly = self.anomaly_detector.is_anomaly(reading)

        # 4. Generate Local Alerts
        alerts = self._generate_alerts(reading, health_score, is_ai_anomaly)

        # 5. Run Predictive Cooling Algorithm
        prediction = self._predict_cooling(reading)

        # 5. Compute Sliding Window Aggregates
        aggregates = self._compute_aggregates(rack_id)

        # 6. Determine Dynamic Sampling Interval
        sampling_interval = self._get_sampling_interval(status)

        # 7. Check if event is significant (Filtering)
        is_significant = self._check_significance(rack_id, reading, health_score, alerts)

        # Create processed event
        metrics_dict = {
            "temperature": reading.temperature,
            "humidity": reading.humidity,
            "cpu": reading.cpu,
            "memory": reading.memory,
            "disk": reading.disk,
            "fan": reading.fan,
            "power": reading.power,
            "airflow": reading.airflow,
            "network": reading.network,
            "vibration": reading.vibration
        }

        processed_event = FogProcessedEvent(
            rackId=rack_id,
            timestamp=reading.timestamp,
            healthScore=health_score,
            status=status,
            metrics=metrics_dict,
            aggregates=aggregates,
            prediction=prediction,
            alerts=alerts,
            dynamicSamplingInterval=sampling_interval,
            isSignificant=is_significant
        )

        if is_significant:
            self.last_sent_event[rack_id] = processed_event

        return processed_event

    def _calculate_health(self, reading: SensorReading) -> Tuple[float, str]:
        score = 100.0

        # Deduct for High Temperature
        if reading.temperature > 30.0:
            excess = reading.temperature - 30.0
            score -= excess * 3.5  # Heavy deduction for overheating
        
        # Deduct for Extreme Humidity
        if reading.humidity < 20.0:
            score -= (20.0 - reading.humidity) * 0.5
        elif reading.humidity > 60.0:
            score -= (reading.humidity - 60.0) * 0.5

        # Deduct for High CPU & Memory
        if reading.cpu > 80.0:
            score -= (reading.cpu - 80.0) * 0.8
        if reading.memory > 85.0:
            score -= (reading.memory - 85.0) * 1.0

        # Deduct for Fan anomalies (fan speed mismatching CPU power)
        # Expected fan speed is baseline (1000 RPM) + CPU-dependent fan speed
        # If CPU > 70% but Fan Speed < 1500 RPM, it's a cooling/fan issue
        if reading.fan < 500.0:
            score -= 40.0  # Fan failure
        elif reading.cpu > 70.0 and reading.fan < 1500.0:
            score -= 20.0


        # Deduct for High Vibration
        if reading.vibration > 0.4:
            score -= (reading.vibration - 0.4) * 50.0

        # Deduct for extreme power consumption
        if reading.power > 800.0:
            score -= (reading.power - 800.0) * 0.05

        score = max(0.0, min(100.0, score))

        # Status threshold
        if score >= 80.0:
            status = "Healthy"
        elif score >= 50.0:
            status = "Warning"
        elif score >= 30.0:
            status = "Critical"
        else:
            status = "Failure"

        return round(score, 1), status

    def _generate_alerts(self, reading: SensorReading, health_score: float, is_ai_anomaly: bool) -> List[Alert]:
        alerts = []
        now_str = datetime.now(timezone.utc).isoformat()

        # Temp alerts
        if reading.temperature > 40.0:
            alerts.append(Alert(
                rackId=reading.rackId,
                timestamp=now_str,
                level="EMERGENCY",
                metric="temperature",
                message=f"Critical Overheating: {reading.temperature}°C exceeds safe limits!",
                value=reading.temperature
            ))
        elif reading.temperature > 35.0:
            alerts.append(Alert(
                rackId=reading.rackId,
                timestamp=now_str,
                level="CRITICAL",
                metric="temperature",
                message=f"High Temperature: {reading.temperature}°C",
                value=reading.temperature
            ))
        elif reading.temperature > 32.0:
            alerts.append(Alert(
                rackId=reading.rackId,
                timestamp=now_str,
                level="WARNING",
                metric="temperature",
                message=f"Elevated Temperature: {reading.temperature}°C",
                value=reading.temperature
            ))

        # Fan alerts
        if reading.fan < 300.0:
            alerts.append(Alert(
                rackId=reading.rackId,
                timestamp=now_str,
                level="EMERGENCY",
                metric="fan",
                message="Critical Fan Stoppage Detected!",
                value=reading.fan
            ))
        elif reading.fan < 1000.0:
            alerts.append(Alert(
                rackId=reading.rackId,
                timestamp=now_str,
                level="CRITICAL",
                metric="fan",
                message=f"Unusually Low Fan Speed: {reading.fan} RPM",
                value=reading.fan
            ))

        # CPU alerts
        if reading.cpu > 95.0:
            alerts.append(Alert(
                rackId=reading.rackId,
                timestamp=now_str,
                level="CRITICAL",
                metric="cpu",
                message=f"CPU Saturation: {reading.cpu}%",
                value=reading.cpu
            ))
        elif reading.cpu > 85.0:
            alerts.append(Alert(
                rackId=reading.rackId,
                timestamp=now_str,
                level="WARNING",
                metric="cpu",
                message=f"High CPU Usage: {reading.cpu}%",
                value=reading.cpu
            ))

        # Vibration Alert
        if reading.vibration > 0.6:
            alerts.append(Alert(
                rackId=reading.rackId,
                timestamp=now_str,
                level="CRITICAL",
                metric="vibration",
                message=f"Excessive Rack Vibration: {reading.vibration}G",
                value=reading.vibration
            ))

        # Health Alert
        if health_score < 40.0:
            alerts.append(Alert(
                rackId=reading.rackId,
                timestamp=now_str,
                level="CRITICAL",
                metric="health",
                message=f"Rack Health Critical: Score {health_score}",
                value=health_score
            ))

        # AI Anomaly Alert
        if is_ai_anomaly:
            alerts.append(Alert(
                rackId=reading.rackId,
                timestamp=now_str,
                level="CRITICAL",
                metric="ai_anomaly",
                message="Multivariate Anomaly Detected by AI Model",
                value=1.0
            ))

        return alerts

    def _predict_cooling(self, reading: SensorReading) -> PredictiveCoolingRecommendation:
        readings = self.history.get(reading.rackId, [])
        n = len(readings)

        # Fallback to physical baseline if we don't have enough history points for regression
        if n < 3:
            heating_factor = (reading.cpu / 100.0) * 4.0
            cooling_factor = (reading.fan / 3000.0) * 2.2 + (reading.airflow / 20.0) * 1.0
            predicted_temp = reading.temperature + (heating_factor - cooling_factor)
            predicted_temp = max(18.0, round(predicted_temp, 2))
        else:
            # Run Least-Squares Linear Regression on historical sliding window
            try:
                first_ts = datetime.fromisoformat(readings[0].timestamp.replace("Z", "+00:00")).timestamp()
                x_vals = [datetime.fromisoformat(r.timestamp.replace("Z", "+00:00")).timestamp() - first_ts for r in readings]
                y_vals = [r.temperature for r in readings]

                sum_x = sum(x_vals)
                sum_y = sum(y_vals)
                sum_xx = sum(x * x for x in x_vals)
                sum_xy = sum(x * y for x, y in zip(x_vals, y_vals))

                denom = n * sum_xx - sum_x * sum_x
                if abs(denom) < 1e-9:
                    m, c = 0.0, sum_y / n
                else:
                    m = (n * sum_xy - sum_x * sum_y) / denom
                    c = (sum_y - m * sum_x) / n

                # Predict temperature 60 seconds from the latest reading
                latest_x = x_vals[-1]
                pred_x = latest_x + 60.0
                predicted_temp = m * pred_x + c
                predicted_temp = max(15.0, min(65.0, round(predicted_temp, 2)))
            except Exception as e:
                # Safe fallback
                logger.error(f"Predictive cooling regression failed: {e}")
                predicted_temp = reading.temperature

        recommendation = "Cooling system normal. No action required."
        urgency = "NONE"

        if predicted_temp > 38.0:
            recommendation = "EMERGENCY: Maximize fan speeds immediately, migrate CPU processes, prepare rack shutdown."
            urgency = "HIGH"
        elif predicted_temp > 34.0:
            recommendation = "CRITICAL: Increase fan RPM to 2800. Adjust cooling airflow registers."
            urgency = "MEDIUM"
        elif predicted_temp > 31.0:
            recommendation = "WARNING: Increase HVAC flow rate or boost local rack fan speed by 300 RPM."
            urgency = "LOW"

        return PredictiveCoolingRecommendation(
            predictedTemp=predicted_temp,
            currentTemp=reading.temperature,
            recommendation=recommendation,
            urgency=urgency
        )


    def _compute_aggregates(self, rack_id: str) -> Dict[str, AggregatedMetrics]:
        readings = self.history[rack_id]
        metrics = ["temperature", "cpu", "memory", "power"]
        aggregates = {}

        for metric in metrics:
            values = [getattr(r, metric) for r in readings]
            count = len(values)
            
            avg_val = sum(values) / count if count > 0 else 0
            min_val = min(values) if count > 0 else 0
            max_val = max(values) if count > 0 else 0
            
            # Standard deviation
            if count > 1:
                variance = sum((x - avg_val) ** 2 for x in values) / (count - 1)
                std_dev = math.sqrt(variance)
            else:
                std_dev = 0.0

            aggregates[metric] = AggregatedMetrics(
                avg=round(avg_val, 2),
                min=round(min_val, 2),
                max=round(max_val, 2),
                std_dev=round(std_dev, 2)
            )
        
        return aggregates

    def _get_sampling_interval(self, status: str) -> int:
        if status == "Healthy":
            return 20
        elif status == "Warning":
            return 10
        elif status == "Critical":
            return 5
        else:  # Failure/Emergency
            return 2

    def _check_significance(self, rack_id: str, reading: SensorReading, health_score: float, alerts: List[Alert]) -> bool:
        # Base case: if we have never sent data for this rack, it is significant.
        if rack_id not in self.last_sent_event:
            return True

        last_event = self.last_sent_event[rack_id]

        # 1. Check for active critical or emergency alerts
        has_new_alert = len(alerts) > len(last_event.alerts) or any(a.level in ["CRITICAL", "EMERGENCY"] for a in alerts)
        if has_new_alert:
            return True

        # 2. Check for substantial temperature change (> 2.0°C)
        temp_diff = abs(reading.temperature - last_event.metrics["temperature"])
        if temp_diff >= 2.0:
            return True

        # 3. Check for substantial CPU change (> 10.0%)
        cpu_diff = abs(reading.cpu - last_event.metrics["cpu"])
        if cpu_diff >= 10.0:
            return True

        # 4. Check for substantial health score change (> 5 points)
        health_diff = abs(health_score - last_event.healthScore)
        if health_diff >= 5.0:
            return True

        # 5. Heartbeat limit: Send at least once every 2 minutes (120 seconds) to ensure data is fresh.
        last_time = datetime.fromisoformat(last_event.timestamp.replace("Z", "+00:00"))
        curr_time = datetime.fromisoformat(reading.timestamp.replace("Z", "+00:00"))
        time_elapsed = (curr_time - last_time).total_seconds()
        if time_elapsed >= 120.0:
            return True

        return False
