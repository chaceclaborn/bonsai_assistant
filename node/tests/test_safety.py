"""Interlock tests. Every case here is a reason NOT to water."""

from datetime import datetime, timedelta

import pytest

from bonsai_node.safety import WateringLimits, blocked_by, evaluate, in_window


def base(**over):
    args = dict(
        moisture=20.0,
        trigger_pct=30.0,
        limits=WateringLimits(),
        last_watered_at=None,
        consecutive_low_readings=3,
        min_consecutive_low=3,
        watering_enabled=True,
        reservoir_ok=True,
        sensor_healthy=True,
    )
    args.update(over)
    return args


def names_blocked(**over):
    return {c.name for c in blocked_by(evaluate(**base(**over)))}


def test_all_clear_allows_watering():
    assert names_blocked() == set()


def test_disabled_blocks():
    assert "enabled" in names_blocked(watering_enabled=False)


def test_no_reading_blocks():
    assert "has_reading" in names_blocked(moisture=None)


def test_unhealthy_sensor_blocks():
    # The most important one: without a trustworthy number there is no basis
    # for watering at all.
    assert "sensor_healthy" in names_blocked(sensor_healthy=False)


def test_moisture_above_trigger_blocks():
    assert "below_trigger" in names_blocked(moisture=45.0)


def test_single_low_reading_is_not_enough():
    assert "confirmed_low" in names_blocked(consecutive_low_readings=1)


def test_cooldown_blocks():
    assert "cooldown" in names_blocked(last_watered_at=datetime.now() - timedelta(hours=2))


def test_cooldown_expired_allows():
    assert "cooldown" not in names_blocked(last_watered_at=datetime.now() - timedelta(hours=25))


@pytest.mark.parametrize("reservoir", [False, None])
def test_empty_or_unknown_reservoir_blocks(reservoir):
    # Unknown must be treated as empty. A float switch that stops answering is
    # not evidence that there is water.
    assert "reservoir" in names_blocked(reservoir_ok=reservoir)


def test_outside_window_blocks():
    now_hour = datetime.now().hour
    start = (now_hour + 2) % 24
    end = (now_hour + 4) % 24
    limits = WateringLimits(window_start_hour=start, window_end_hour=end)
    assert "time_window" in names_blocked(limits=limits)


def test_window_wrapping_midnight():
    assert in_window(datetime(2026, 1, 1, 23), 22, 6) is True
    assert in_window(datetime(2026, 1, 1, 3), 22, 6) is True
    assert in_window(datetime(2026, 1, 1, 12), 22, 6) is False


def test_cloud_cannot_raise_the_hard_ceiling():
    # A hostile or buggy desired_state asking for an hour of pumping is clamped
    # to the locally-enforced absolute maximum.
    hostile = WateringLimits(max_run_seconds=3600).clamped()
    assert hostile.max_run_seconds == WateringLimits.ABSOLUTE_MAX_RUN_SECONDS == 300


def test_cloud_can_lower_the_ceiling():
    assert WateringLimits(max_run_seconds=60).clamped().max_run_seconds == 60
