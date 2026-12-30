from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient

from api.server import create_app


def make_fake_components():
    automation = MagicMock()
    automation.running = True
    automation.get_status.return_value = {
        "running": True,
        "current_state": "HEALTHY",
        "last_moisture": 45.2,
        "adaptive_threshold": 22,
        "consecutive_low_readings": 0,
        "automation_active": False,
        "can_water": True,
        "schedule": {},
    }

    data_manager = MagicMock()
    data_manager.get_moisture_history.return_value = [
        SimpleNamespace(
            timestamp=datetime.now() - timedelta(minutes=5),
            moisture_percent=45.2,
            raw_value=15000,
            sensor_channel=0,
        )
    ]
    data_manager.get_watering_history.return_value = []
    data_manager.get_daily_summary.return_value = {
        "date": datetime.now().date(),
        "moisture_avg": 45.2,
        "moisture_min": 30.1,
        "moisture_max": 50.5,
        "readings_count": 100,
        "watering_events": 1,
        "total_water_time": 5.0,
    }
    data_manager.get_journal_entries.return_value = []

    pump = MagicMock()
    pump.get_statistics.return_value = {
        "total_runtime": 0.0,
        "currently_running": False,
        "currently_pulsing": False,
    }
    pump.get_status.return_value = "OFF"
    pump.is_running.return_value = False

    sensor = MagicMock()
    sensor.get_diagnostics.return_value = {
        "available": True,
        "trend": "stable",
    }
    sensor.is_simulated = False
    pump.is_simulated = False

    return automation, data_manager, pump, sensor


def make_client():
    automation, data_manager, pump, sensor = make_fake_components()
    app = create_app(
        automation=automation,
        data_manager=data_manager,
        pump=pump,
        sensor=sensor,
        ai_service=None,
        config=None,
    )
    return TestClient(app), automation, data_manager, pump, sensor


def test_health_endpoint():
    client, _, _, _, _ = make_client()
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"


def test_current_sensor_endpoint():
    client, _, _, _, _ = make_client()
    response = client.get("/sensors/current")
    assert response.status_code == 200
    body = response.json()
    assert body["moisture"] == 45.2
    assert body["state"] == "HEALTHY"
    assert body["threshold"] == 22


def test_sensor_history_endpoint():
    client, _, _, _, _ = make_client()
    response = client.get("/sensors/history?hours=12")
    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert body[0]["moisture"] == 45.2


def test_pump_status_endpoint():
    client, _, _, _, _ = make_client()
    response = client.get("/pump/status")
    assert response.status_code == 200
    assert response.json()["currently_running"] is False


def test_manual_water_endpoint_calls_automation():
    client, automation, _, _, _ = make_client()
    response = client.post("/pump/water", json={"duration_seconds": 3.0, "pulse": False})
    assert response.status_code == 200
    automation.manual_water.assert_called_once_with(duration=3.0, pulse=False)


def test_water_validation_rejects_too_long():
    client, _, _, _, _ = make_client()
    response = client.post("/pump/water", json={"duration_seconds": 999})
    assert response.status_code == 422


def test_chat_endpoint_returns_503_when_no_ai_service():
    client, _, _, _, _ = make_client()
    response = client.post("/chat", json={"message": "hi"})
    assert response.status_code == 503


def test_journal_add_and_list():
    client, _, data_manager, _, _ = make_client()
    response = client.post("/journal", json={"title": "Repotted", "content": "Spring repot"})
    assert response.status_code == 200
    data_manager.add_journal_entry.assert_called_once()
