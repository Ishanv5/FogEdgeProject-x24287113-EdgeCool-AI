#!/usr/bin/env python3
import sys
from datetime import datetime, timezone

try:
    from backend.schemas import SensorReading
    from backend.services.fog_processor import FogProcessor
    print("✓ Successfully imported backend schemas and FogProcessor.")
except ImportError as e:
    print(f"✗ Failed to import backend modules: {e}")
    sys.exit(1)

def run_tests():
    processor = FogProcessor()
    
    # Test 1: Normal Reading -> Should be Healthy (Health = 100)
    normal_reading = SensorReading(
        rackId="rack-001",
        timestamp=datetime.now(timezone.utc).isoformat(),
        temperature=22.5,
        humidity=40.0,
        cpu=15.0,
        memory=25.0,
        disk=30.0,
        fan=1200.0,
        power=220.0,
        airflow=12.0,
        network=50.0,
        vibration=0.02
    )
    
    event = processor.process_reading(normal_reading)
    print(f"Test 1 (Normal): Health = {event.healthScore}, Status = {event.status}")
    assert event.healthScore == 100.0
    assert event.status == "Healthy"
    assert event.dynamicSamplingInterval == 20
    print("✓ Test 1 Passed.")
    
    # Test 2: Overheating Reading -> Should trigger Warning/Critical
    hot_reading = SensorReading(
        rackId="rack-001",
        timestamp=datetime.now(timezone.utc).isoformat(),
        temperature=36.0,  # 6 degrees above 30 -> deduction = 6 * 3.5 = 21 -> health = 79
        humidity=40.0,
        cpu=15.0,
        memory=25.0,
        disk=30.0,
        fan=1200.0,
        power=220.0,
        airflow=12.0,
        network=50.0,
        vibration=0.02
    )
    
    event = processor.process_reading(hot_reading)
    print(f"Test 2 (Overheating): Health = {event.healthScore}, Status = {event.status}")
    assert event.healthScore == 79.0
    assert event.status == "Warning"
    assert event.dynamicSamplingInterval == 10
    print("✓ Test 2 Passed.")

    # Test 3: Fan failure + Overheating -> Should trigger Critical/Failure and Alerts
    critical_reading = SensorReading(
        rackId="rack-001",
        timestamp=datetime.now(timezone.utc).isoformat(),
        temperature=41.0,  # 11 degrees above 30 -> deduction = 38.5 -> health = 61.5
        humidity=40.0,
        cpu=85.0,  # cpu > 80 -> deduction = 5 * 0.8 = 4.0
        memory=25.0,
        disk=30.0,
        fan=200.0,  # fan failure -> deduction = 40.0
        # total health = 100 - 38.5 - 4.0 - 40.0 = 17.5
        power=150.0,
        airflow=0.5,
        network=50.0,
        vibration=0.01
    )
    
    event = processor.process_reading(critical_reading)
    print(f"Test 3 (Critical Failure): Health = {event.healthScore}, Status = {event.status}")
    print(f"Test 3 Alerts generated: {[a.message for a in event.alerts]}")
    assert event.healthScore == 17.5
    assert event.status == "Failure"
    assert event.dynamicSamplingInterval == 2
    assert any(a.level == "EMERGENCY" for a in event.alerts)
    print("✓ Test 3 Passed.")
    
    print("\n✓ All local backend processor tests passed successfully!")

if __name__ == "__main__":
    run_tests()
