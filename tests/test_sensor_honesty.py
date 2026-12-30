"""When mock hardware is in use, the API must NOT report fake values as real.

Real readings must be hidden, is_simulated must be true, sensor_available false.
"""

from datetime import datetime
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from api.server import create_app
from simulation.mock_sensor import MockSoilMoistureSensor
from simulation.mock_pump import MockPumpController
from simulation.mock_display import MockDisplay
from hardware.sensors.soil_moisture_sensor import SoilMoistureSensor


def make_simulated_app():
    automation = MagicMock()
    automation.running = True
    automation.get_status.return_value = {
        "running": True,
        "current_state": "healthy",
        "last_moisture": 45.0,
        "adaptive_threshold": 22,
        "consecutive_low_readings": 0,
        "automation_active": False,
        "can_water": True,
        "schedule": {},
    }
    data_manager = MagicMock()
    sensor = MockSoilMoistureSensor(lambda: 45.0)
    pump = MockPumpController()
    return create_app(automation, data_manager, pump, sensor, ai_service=None, config=None)


def test_mock_sensor_class_attribute_is_simulated_true():
    assert MockSoilMoistureSensor.is_simulated is True
    assert MockPumpController.is_simulated is True
    assert MockDisplay.is_simulated is True


def test_real_sensor_class_attribute_is_simulated_false():
    assert SoilMoistureSensor.is_simulated is False


def test_current_sensor_endpoint_hides_moisture_when_simulated():
    """When the mock sensor is in use, moisture must come back as null, not 45.0."""
    client = TestClient(make_simulated_app())
    response = client.get("/sensors/current")
    assert response.status_code == 200
    body = response.json()
    assert body["is_simulated"] is True
    assert body["sensor_available"] is False
    assert body["moisture"] is None


def test_pump_status_reports_simulated_flag():
    client = TestClient(make_simulated_app())
    response = client.get("/pump/status")
    assert response.status_code == 200
    assert response.json()["is_simulated"] is True


def test_websocket_hides_moisture_when_simulated():
    client = TestClient(make_simulated_app())
    with client.websocket_connect("/ws/live") as ws:
        message = ws.receive_json()
        assert message["is_simulated"] is True
        assert message["moisture"] is None


def test_real_hardware_path_returns_actual_moisture():
    """Sanity check — when sensor.is_simulated is False, the real value flows through."""
    automation = MagicMock()
    automation.running = True
    automation.get_status.return_value = {
        "running": True,
        "current_state": "healthy",
        "last_moisture": 38.5,
        "adaptive_threshold": 22,
        "consecutive_low_readings": 0,
        "automation_active": False,
        "can_water": True,
        "schedule": {},
    }
    data_manager = MagicMock()
    real_sensor = MagicMock()
    real_sensor.is_simulated = False
    real_sensor.get_diagnostics.return_value = {"available": True, "trend": "falling"}
    pump = MagicMock()
    pump.is_simulated = False
    pump.get_statistics.return_value = {"currently_running": False}

    app = create_app(automation, data_manager, pump, real_sensor, ai_service=None, config=None)
    client = TestClient(app)
    body = client.get("/sensors/current").json()

    assert body["is_simulated"] is False
    assert body["sensor_available"] is True
    assert body["moisture"] == 38.5
