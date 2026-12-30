"""Test automation_controller state transitions with mock hardware."""

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from core.automation_controller import AutomationController, PlantState


def make_config(threshold=22):
    return SimpleNamespace(
        sensor=SimpleNamespace(
            moisture_threshold=threshold,
            sensor_warning_interval=60,
        ),
        pump=SimpleNamespace(
            initial_run_duration=1.0,
            pulse_duration=15.0,
            pulse_on_time=0.3,
            pulse_off_time=0.3,
            post_water_wait=30,
        ),
        system=SimpleNamespace(refresh_interval_sec=1),
    )


def make_controller(threshold=22, can_water=True):
    sensor = MagicMock()
    pump = MagicMock()
    display = MagicMock()
    cooldown = MagicMock()
    cooldown.can_water.return_value = can_water
    data_manager = MagicMock()
    data_manager.get_moisture_history.return_value = []
    data_manager.get_watering_history.return_value = []

    return AutomationController(
        sensor=sensor,
        pump=pump,
        display=display,
        cooldown_manager=cooldown,
        data_manager=data_manager,
        config=make_config(threshold=threshold),
    )


def test_high_moisture_returns_healthy():
    controller = make_controller(threshold=22)
    state = controller._calculate_plant_state(moisture=50.0)
    assert state == PlantState.HEALTHY


def test_below_threshold_returns_needs_water():
    controller = make_controller(threshold=22)
    state = controller._calculate_plant_state(moisture=18.0)
    assert state == PlantState.NEEDS_WATER


def test_below_half_threshold_returns_critical():
    controller = make_controller(threshold=22)
    state = controller._calculate_plant_state(moisture=8.0)
    assert state == PlantState.CRITICAL


def test_recently_watered_when_cooldown_active():
    controller = make_controller(threshold=22, can_water=False)
    state = controller._calculate_plant_state(moisture=50.0)
    assert state == PlantState.RECENTLY_WATERED


def test_low_readings_counter_increments_when_needs_water():
    controller = make_controller(threshold=22)
    controller._calculate_plant_state(moisture=15.0)
    controller._calculate_plant_state(moisture=15.0)
    assert controller.consecutive_low_readings == 2


def test_low_readings_counter_resets_on_high_reading():
    controller = make_controller(threshold=22)
    controller._calculate_plant_state(moisture=15.0)
    controller._calculate_plant_state(moisture=15.0)
    controller._calculate_plant_state(moisture=50.0)
    assert controller.consecutive_low_readings == 0


def test_get_status_returns_expected_keys():
    controller = make_controller()
    status = controller.get_status()
    assert set(status.keys()) >= {
        "running", "current_state", "last_moisture",
        "adaptive_threshold", "consecutive_low_readings",
        "automation_active", "can_water", "schedule",
    }


def test_set_schedule_persists():
    controller = make_controller()
    schedule = {"monday": ["08:00", "18:00"]}
    controller.set_schedule(schedule)
    assert controller.watering_schedule == schedule
