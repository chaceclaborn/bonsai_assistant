"""Tests for the simulation mock classes used during Windows development."""

import pytest

from simulation.mock_sensor import MockSoilMoistureSensor
from simulation.mock_pump import MockPumpController


def test_mock_sensor_returns_value_in_valid_range():
    sensor = MockSoilMoistureSensor(lambda: 45.0)
    reading = sensor.read_moisture_percent()
    assert reading is not None
    assert 0 <= reading <= 100


def test_mock_sensor_uses_provided_function():
    sensor = MockSoilMoistureSensor(lambda: 30.0)
    readings = [sensor.read_moisture_percent() for _ in range(5)]
    for r in readings:
        assert 28 < r < 32


def test_mock_sensor_returns_none_when_unavailable():
    sensor = MockSoilMoistureSensor(lambda: 50.0)
    sensor.available = False
    assert sensor.read_moisture_percent() is None


def test_mock_pump_initial_state_off():
    pump = MockPumpController()
    assert pump.get_status() == "OFF"


def test_mock_pump_can_be_turned_on_and_off():
    pump = MockPumpController()
    pump.turn_on()
    assert pump.get_status() == "ON"
    pump.turn_off()
    assert pump.get_status() == "OFF"


def test_mock_pump_run_timed_sets_status_on():
    pump = MockPumpController()
    pump.run_timed(2)
    assert pump.get_status() == "ON"


def test_mock_pump_runtime_starts_zero():
    pump = MockPumpController()
    assert pump.get_runtime_seconds() == 0
