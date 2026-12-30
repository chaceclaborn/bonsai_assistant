"""Integration tests for /chat (with mocked AI) and the /ws/live WebSocket."""

import asyncio
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from fastapi.testclient import TestClient

from api.server import create_app


def make_components():
    automation = MagicMock()
    automation.running = True
    automation.get_status.return_value = {
        "running": True,
        "current_state": "HEALTHY",
        "last_moisture": 45.0,
        "adaptive_threshold": 22,
        "consecutive_low_readings": 0,
        "automation_active": False,
        "can_water": True,
        "schedule": {},
    }

    data_manager = MagicMock()
    data_manager.get_moisture_history.return_value = []
    data_manager.get_watering_history.return_value = []
    data_manager.get_journal_entries.return_value = [
        {
            "timestamp": datetime.now(),
            "entry_type": "NOTE",
            "title": "Welcome",
            "content": "First entry",
            "tags": [],
            "image_path": None,
        }
    ]

    pump = MagicMock()
    pump.get_statistics.return_value = {"currently_running": False}
    pump.get_status.return_value = "OFF"

    sensor = MagicMock()
    sensor.get_diagnostics.return_value = {"available": True, "trend": "stable"}
    sensor.is_simulated = False
    pump.is_simulated = False

    return automation, data_manager, pump, sensor


def test_chat_endpoint_routes_through_ai_service():
    automation, data_manager, pump, sensor = make_components()

    ai_service = MagicMock()
    ai_service.chat.return_value = "Your bonsai is thriving."

    app = create_app(automation, data_manager, pump, sensor, ai_service, config=None)
    client = TestClient(app)

    response = client.post("/chat", json={"message": "How am I doing?"})

    assert response.status_code == 200
    assert response.json() == {"reply": "Your bonsai is thriving."}
    ai_service.chat.assert_called_once_with("How am I doing?")


def test_chat_reset_calls_service_reset():
    automation, data_manager, pump, sensor = make_components()
    ai_service = MagicMock()
    app = create_app(automation, data_manager, pump, sensor, ai_service, config=None)
    client = TestClient(app)

    response = client.post("/chat/reset")
    assert response.status_code == 200
    ai_service.reset.assert_called_once()


def test_chat_reset_returns_ok_when_no_service():
    automation, data_manager, pump, sensor = make_components()
    app = create_app(automation, data_manager, pump, sensor, ai_service=None, config=None)
    client = TestClient(app)
    response = client.post("/chat/reset")
    assert response.status_code == 200


def test_journal_get_returns_entries():
    automation, data_manager, pump, sensor = make_components()
    app = create_app(automation, data_manager, pump, sensor, ai_service=None, config=None)
    client = TestClient(app)
    response = client.get("/journal")
    assert response.status_code == 200
    body = response.json()
    assert len(body) == 1
    assert body[0]["title"] == "Welcome"


def test_today_summary_endpoint():
    automation, data_manager, pump, sensor = make_components()
    data_manager.get_daily_summary.return_value = {
        "moisture_avg": 42.0, "moisture_min": 30.0, "moisture_max": 50.0,
        "readings_count": 100, "watering_events": 1, "total_water_time": 5.0,
    }
    app = create_app(automation, data_manager, pump, sensor, ai_service=None, config=None)
    client = TestClient(app)
    response = client.get("/summary/today")
    assert response.status_code == 200
    assert response.json()["moisture_avg"] == 42.0


def test_websocket_live_streams_sensor_state():
    """First message arrives before the loop's sleep, so no patching needed."""
    automation, data_manager, pump, sensor = make_components()
    app = create_app(automation, data_manager, pump, sensor, ai_service=None, config=None)
    client = TestClient(app)

    with client.websocket_connect("/ws/live") as ws:
        message = ws.receive_json()
        assert "moisture" in message
        assert "state" in message
        assert "pump_status" in message
        assert "timestamp" in message
        assert message["moisture"] == 45.0
        assert message["pump_status"] == "OFF"


def test_chat_endpoint_with_invalid_payload():
    automation, data_manager, pump, sensor = make_components()
    app = create_app(automation, data_manager, pump, sensor, ai_service=MagicMock(), config=None)
    client = TestClient(app)
    response = client.post("/chat", json={})
    assert response.status_code == 422


def test_water_endpoint_rejects_zero_duration():
    automation, data_manager, pump, sensor = make_components()
    app = create_app(automation, data_manager, pump, sensor, ai_service=None, config=None)
    client = TestClient(app)
    response = client.post("/pump/water", json={"duration_seconds": 0})
    assert response.status_code == 422
