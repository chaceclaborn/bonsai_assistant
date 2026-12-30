"""Tests that exercise the chat() path with a mocked Anthropic SDK."""

from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from services.ai_service import BonsaiAIService
from services.bonsai_knowledge import BONSAI_SYSTEM_PROMPT


def make_components():
    automation = MagicMock()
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
    data_manager.get_watering_history.return_value = []
    return automation, data_manager


def fake_response(text: str):
    return SimpleNamespace(content=[SimpleNamespace(type="text", text=text)])


def test_chat_calls_anthropic_with_cache_control(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    automation, data_manager = make_components()

    mock_client = MagicMock()
    mock_client.messages.create.return_value = fake_response("Looks healthy.")

    service = BonsaiAIService(data_manager, automation)
    service.client = mock_client
    service.available = True

    reply = service.chat("How is my tree?")

    assert reply == "Looks healthy."
    mock_client.messages.create.assert_called_once()
    kwargs = mock_client.messages.create.call_args.kwargs

    assert kwargs["model"] == "claude-sonnet-4-6"
    assert isinstance(kwargs["system"], list)
    assert kwargs["system"][0]["cache_control"] == {"type": "ephemeral"}
    assert kwargs["system"][0]["text"] == BONSAI_SYSTEM_PROMPT


def test_chat_injects_live_sensor_data_into_user_message(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    automation, data_manager = make_components()
    automation.get_status.return_value["last_moisture"] = 17.5
    automation.get_status.return_value["current_state"] = "NEEDS_WATER"

    mock_client = MagicMock()
    mock_client.messages.create.return_value = fake_response("Water it now.")

    service = BonsaiAIService(data_manager, automation)
    service.client = mock_client
    service.available = True

    service.chat("What should I do?")

    sent_messages = mock_client.messages.create.call_args.kwargs["messages"]
    user_content = sent_messages[-1]["content"]
    assert "17.5%" in user_content
    assert "NEEDS_WATER" in user_content
    assert "What should I do?" in user_content


def test_chat_persists_conversation_history(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    automation, data_manager = make_components()

    mock_client = MagicMock()
    mock_client.messages.create.side_effect = [
        fake_response("First reply."),
        fake_response("Second reply."),
    ]

    service = BonsaiAIService(data_manager, automation)
    service.client = mock_client
    service.available = True

    service.chat("First question")
    service.chat("Second question")

    second_call_messages = mock_client.messages.create.call_args_list[1].kwargs["messages"]
    assert len(second_call_messages) == 3
    assert second_call_messages[0]["role"] == "user"
    assert second_call_messages[1]["role"] == "assistant"
    assert second_call_messages[1]["content"] == "First reply."
    assert second_call_messages[2]["role"] == "user"


def test_chat_handles_anthropic_api_error(monkeypatch):
    import anthropic
    import httpx

    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    automation, data_manager = make_components()

    mock_client = MagicMock()
    fake_response = httpx.Response(status_code=429, request=httpx.Request("POST", "http://x"))
    error = anthropic.APIStatusError(message="rate limited", response=fake_response, body=None)
    mock_client.messages.create.side_effect = error

    service = BonsaiAIService(data_manager, automation)
    service.client = mock_client
    service.available = True

    reply = service.chat("hi")
    assert "429" in reply


def test_chat_handles_connection_error(monkeypatch):
    import anthropic
    import httpx

    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    automation, data_manager = make_components()

    mock_client = MagicMock()
    mock_client.messages.create.side_effect = anthropic.APIConnectionError(
        request=httpx.Request("POST", "http://x")
    )

    service = BonsaiAIService(data_manager, automation)
    service.client = mock_client
    service.available = True

    reply = service.chat("hi")
    assert "connect" in reply.lower()


def test_bonsai_system_prompt_is_large_enough_to_cache():
    """Sonnet 4.6 needs ≥2048 token prefix to cache. Roughly chars/3.5."""
    estimated_tokens = len(BONSAI_SYSTEM_PROMPT) / 3.5
    assert estimated_tokens >= 2200, (
        f"System prompt is only ~{estimated_tokens:.0f} tokens — below the 2048 "
        "minimum for Sonnet 4.6 prompt caching. Cache reads will silently fail."
    )
