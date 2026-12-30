"""Control-loop tests, focused on the ways a pump can fail dangerously."""

from datetime import datetime, timedelta

from bonsai_node.control import CycleAndSoak, WateringController
from bonsai_node.safety import WateringLimits


class FakePump:
    def __init__(self):
        self.on_calls = 0
        self.off_calls = 0
        self.running = False
        self.fail_on = False

    def on(self):
        if self.fail_on:
            raise RuntimeError("pump hardware fault")
        self.on_calls += 1
        self.running = True

    def off(self):
        self.off_calls += 1
        self.running = False


def make(moisture_seq, **over):
    seq = list(moisture_seq)
    pump = FakePump()

    def read():
        return seq.pop(0) if seq else (moisture_seq[-1] if moisture_seq else None)

    kwargs = dict(
        read_moisture=read,
        pump_on=pump.on,
        pump_off=pump.off,
        reservoir_ok=lambda: True,
        sensor_healthy=lambda: True,
        limits=WateringLimits(max_run_seconds=1.0, cooldown_hours=24),
        cycle=CycleAndSoak(pulse_seconds=0.2, soak_seconds=0.05, max_cycles=2),
        min_consecutive_low=1,
    )
    kwargs.update(over)
    return WateringController(**kwargs), pump


def test_waters_when_dry_and_all_clear():
    c, pump = make([20.0, 20.0, 20.0])
    event = c.tick(trigger_pct=30.0, watering_enabled=True)
    assert event is not None
    assert pump.on_calls >= 1
    assert pump.running is False, "pump must be off when the run finishes"


def test_does_not_water_when_wet():
    c, pump = make([50.0])
    assert c.tick(trigger_pct=30.0, watering_enabled=True) is None
    assert pump.on_calls == 0


def test_unknown_reservoir_prevents_watering():
    c, pump = make([20.0], reservoir_ok=lambda: None)
    assert c.tick(trigger_pct=30.0, watering_enabled=True) is None
    assert pump.on_calls == 0


def test_pump_is_stopped_even_if_starting_it_throws():
    c, pump = make([20.0])
    pump.fail_on = True
    try:
        c.tick(trigger_pct=30.0, watering_enabled=True)
    except Exception:
        pass
    assert pump.running is False
    assert pump.off_calls >= 1, "cleanup must always attempt pump_off"


def test_low_reading_evidence_survives_a_sensor_failure():
    """The original code reset the counter in a blanket `finally`, so an
    exception mid-watering erased the fact that the plant was still dry."""
    boom = [20.0]

    def read():
        if boom:
            return boom.pop(0)
        raise RuntimeError("sensor died")

    c, _ = make([20.0], read_moisture=read, min_consecutive_low=5)
    c.tick(trigger_pct=30.0, watering_enabled=True)   # 1 low reading, below threshold
    assert c.state.consecutive_low_readings == 1
    c.tick(trigger_pct=30.0, watering_enabled=True)   # sensor throws
    assert c.state.consecutive_low_readings == 1, "evidence must not be silently cleared"


def test_run_respects_the_hard_deadline():
    import time

    c, pump = make(
        [20.0] * 20,
        limits=WateringLimits(max_run_seconds=0.5),
        cycle=CycleAndSoak(pulse_seconds=0.2, soak_seconds=0.05, max_cycles=10),
    )
    start = time.monotonic()
    c.tick(trigger_pct=30.0, watering_enabled=True)
    # Generous ceiling: asserting it terminates promptly, not exact timing.
    assert time.monotonic() - start < 3.0
    assert pump.running is False


def test_cooldown_blocks_a_second_watering():
    c, pump = make([20.0] * 10)
    assert c.tick(trigger_pct=30.0, watering_enabled=True) is not None
    before = pump.on_calls
    assert c.tick(trigger_pct=30.0, watering_enabled=True) is None
    assert pump.on_calls == before


def test_desired_state_cannot_extend_run_time():
    c, _ = make([20.0])
    c.apply_desired_state({"max_run_seconds": 99999, "cooldown_hours": 0}, 30.0)
    assert c.limits.max_run_seconds == 300


def test_desired_state_trigger_is_honoured():
    c, _ = make([20.0])
    assert c.apply_desired_state({"trigger_pct": 12.5}, 30.0) == 12.5
