from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from services.ai_service import BonsaiAIService


def make_fake_data_manager(watering_events=None):
    dm = MagicMock()
    dm.get_watering_history.return_value = watering_events or []
    return dm


def make_fake_automation(state="HEALTHY", moisture=45.2, threshold=22, can_water=True):
    automation = MagicMock()
    automation.get_status.return_value = {
        "running": True,
        "current_state": state,
        "last_moisture": moisture,
        "adaptive_threshold": threshold,
        "consecutive_low_readings": 0,
        "automation_active": False,
        "can_water": can_water,
        "schedule": {},
    }
    return automation


def test_service_unavailable_without_api_key(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    service = BonsaiAIService(make_fake_data_manager(), make_fake_automation())
    assert service.available is False
    reply = service.chat("hello")
    assert "ANTHROPIC_API_KEY" in reply or "anthropic" in reply.lower()


def test_sensor_context_includes_live_state(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    service = BonsaiAIService(
        make_fake_data_manager(),
        make_fake_automation(state="NEEDS_WATER", moisture=18.5, threshold=22),
    )
    context = service._build_sensor_context()
    assert "18.5%" in context
    assert "NEEDS_WATER" in context
    assert "Adaptive watering threshold: 22" in context


def test_sensor_context_handles_missing_moisture(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    automation = make_fake_automation()
    automation.get_status.return_value["last_moisture"] = None
    service = BonsaiAIService(make_fake_data_manager(), automation)
    context = service._build_sensor_context()
    assert "unavailable" in context


def test_sensor_context_summarizes_recent_waterings(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    events = [
        SimpleNamespace(
            timestamp=datetime.now() - timedelta(hours=2),
            event_type="MANUAL",
            duration_seconds=4.5,
            trigger_moisture=20.0,
            notes="",
        ),
    ]
    service = BonsaiAIService(make_fake_data_manager(events), make_fake_automation())
    context = service._build_sensor_context()
    assert "MANUAL" in context
    assert "4.5s" in context


def test_history_trimming_caps_at_max_turns(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    service = BonsaiAIService(make_fake_data_manager(), make_fake_automation())
    service.history = [{"role": "user", "content": str(i)} for i in range(50)]
    service._trim_history(max_turns=10)
    assert len(service.history) == 20


def test_reset_clears_history(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    service = BonsaiAIService(make_fake_data_manager(), make_fake_automation())
    service.history = [{"role": "user", "content": "hi"}]
    service.reset()
    assert service.history == []
