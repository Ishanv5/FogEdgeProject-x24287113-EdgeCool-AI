import logging
from typing import List, Dict, Any, Tuple
from backend.schemas import SensorReading

logger = logging.getLogger("edgecool.ai_models")

# Try to import scikit-learn. Fallback to statistical rule-based logic if unavailable.
try:
    from sklearn.ensemble import IsolationForest
    import numpy as np
    SKLEARN_AVAILABLE = True
    logger.info("scikit-learn is available. Isolation Forest Anomaly Detection active.")
except ImportError:
    SKLEARN_AVAILABLE = False
    logger.warning("scikit-learn not found. Falling back to multivariate statistical rule-based anomaly detection.")

class AnomalyDetector:
    def __init__(self):
        self.buffer_limit = 150
        self.min_training_size = 40
        self.buffer: List[List[float]] = []
        self.model = None
        self.is_trained = False
        
        if SKLEARN_AVAILABLE:
            self.model = IsolationForest(
                n_estimators=50,
                contamination=0.08,  # Expect roughly 8% anomalies in server logs
                random_state=42
            )

    def add_to_buffer(self, reading: SensorReading):
        # Features vector: temperature, cpu, fan, power, vibration, network
        features = [
            reading.temperature,
            reading.cpu,
            reading.fan,
            reading.power,
            reading.vibration,
            reading.network
        ]
        self.buffer.append(features)
        
        # Keep buffer to sliding limit
        if len(self.buffer) > self.buffer_limit:
            self.buffer.pop(0)

        # Trigger model retraining online
        if SKLEARN_AVAILABLE and len(self.buffer) >= self.min_training_size and len(self.buffer) % 20 == 0:
            self._train_model()

    def _train_model(self):
        try:
            X = np.array(self.buffer)
            self.model.fit(X)
            self.is_trained = True
            logger.debug(f"AI Isolation Forest retrained on {len(X)} historical telemetry samples.")
        except Exception as e:
            logger.error(f"Failed to retrain Isolation Forest model: {e}")
            self.is_trained = False

    def is_anomaly(self, reading: SensorReading) -> bool:
        """
        Determines if the current server rack telemetry pattern is anomalous.
        Utilizes Isolation Forest if trained, otherwise falls back to multivariate rules.
        """
        # Always feed data into buffer first
        self.add_to_buffer(reading)
        
        # 1. Isolation Forest Prediction
        if SKLEARN_AVAILABLE and self.is_trained and self.model:
            try:
                features = np.array([[
                    reading.temperature,
                    reading.cpu,
                    reading.fan,
                    reading.power,
                    reading.vibration,
                    reading.network
                ]])
                prediction = self.model.predict(features)
                # Isolation Forest returns -1 for anomaly, 1 for normal
                if prediction[0] == -1:
                    logger.warning(f"AI Model detected multivariate anomaly for rack {reading.rackId}")
                    return True
                return False
            except Exception as e:
                logger.error(f"Error during Isolation Forest inference: {e}")

        # 2. Rule-Based Multivariate Anomaly Fallback (checks correlation anomalies)
        # Anomaly A: High CPU load (>75%) but unusually low power consumption (<180W) - potential sensor/CPU fault
        if reading.cpu > 75.0 and reading.power < 180.0:
            return True
            
        # Anomaly B: High Fan speed (>2500 RPM) but extremely low vibration (<0.02G) - potential bearing issue
        if reading.fan > 2500.0 and reading.vibration < 0.02:
            return True
            
        # Anomaly C: High Temperature (>34°C) but CPU is idle (<15%) - potential HVAC cooling zone failure
        if reading.temperature > 34.0 and reading.cpu < 15.0:
            return True
            
        # Anomaly D: Extreme network flow (>800 Mbps) but CPU is idle (<10%) - potential DDoS / NIC failure
        if reading.network > 800.0 and reading.cpu < 10.0:
            return True

        return False
