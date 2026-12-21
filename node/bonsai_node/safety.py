"""Watering interlocks.

Every one of these is a reason NOT to water. They are deliberately separated
from the control logic so they can be unit-tested without hardware, and so
that adding a new interlock cannot accidentally be bypassed by a change to the
decision logic.

Design rule: a failure of any interlock -- including an exception while
evaluating it -- must result in *not watering*. There is no code path where
uncertainty leads to opening a valve.
"""

from __future__ import annotations

import time
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Callable, Optional


@dataclass(frozen=True)
class Interlock:
    name: str
    ok: bool
    detail: str = ""


@dataclass
class WateringLimits:
    """Hard bounds. The cloud may narrow these; it may never widen them."""

    max_run_seconds: float = 300.0        # absolute ceiling on one watering
    cooldown_hours: float = 24.0
    min_moisture_to_skip: float = 100.0   # above this, never water
    window_start_hour: Optional[int] = None
    window_end_hour: Optional[int] = None

    # A locally-enforced ceiling the cloud cannot raise. Even a malicious or
    # buggy desired_state cannot make the pump run longer than this.
    ABSOLUTE_MAX_RUN_SECONDS: float = 300.0

    def clamped(self) -> "WateringLimits":
        return WateringLimits(
            max_run_seconds=min(self.max_run_seconds, self.ABSOLUTE_MAX_RUN_SECONDS),
            cooldown_hours=max(self.cooldown_hours, 0.0),
            min_moisture_to_skip=self.min_moisture_to_skip,
            window_start_hour=self.window_start_hour,
            window_end_hour=self.window_end_hour,
        )


def in_window(now: datetime, start_hour: Optional[int], end_hour: Optional[int]) -> bool:
    """Inclusive of start, exclusive of end. No window configured means always."""
    if start_hour is None or end_hour is None:
        return True
    h = now.hour
    if start_hour == end_hour:
        return True
    if start_hour < end_hour:
        return start_hour <= h < end_hour
    return h >= start_hour or h < end_hour  # window wraps midnight


def evaluate(
    *,
    moisture: Optional[float],
    trigger_pct: float,
    limits: WateringLimits,
    last_watered_at: Optional[datetime],
    consecutive_low_readings: int,
    min_consecutive_low: int,
    watering_enabled: bool,
    reservoir_ok: Optional[bool],
    sensor_healthy: bool,
    now: Optional[datetime] = None,
) -> list[Interlock]:
    """Return every interlock, evaluated. Water only if all .ok are True."""
    now = now or datetime.now()
    limits = limits.clamped()
    checks: list[Interlock] = []

    checks.append(Interlock("enabled", bool(watering_enabled), "watering disabled for this plant"))

    # An unreadable sensor is the single most dangerous state: without a
    # trustworthy number there is no basis for watering at all.
    checks.append(Interlock("sensor_healthy", bool(sensor_healthy), "sensor unhealthy or unreadable"))
    checks.append(Interlock("has_reading", moisture is not None, "no moisture reading"))

    if moisture is not None:
        checks.append(
            Interlock("below_trigger", moisture < trigger_pct, f"moisture {moisture:.1f}% >= trigger {trigger_pct:.1f}%")
        )
        checks.append(
            Interlock(
                "not_already_wet",
                moisture < limits.min_moisture_to_skip,
                f"moisture {moisture:.1f}% above skip threshold",
            )
        )

    # Require several consecutive low readings so one noisy sample can't water.
    checks.append(
        Interlock(
            "confirmed_low",
            consecutive_low_readings >= min_consecutive_low,
            f"{consecutive_low_readings}/{min_consecutive_low} consecutive low readings",
        )
    )

    if last_watered_at is None:
        checks.append(Interlock("cooldown", True, "never watered"))
    else:
        elapsed = now - last_watered_at
        required = timedelta(hours=limits.cooldown_hours)
        checks.append(
            Interlock("cooldown", elapsed >= required, f"only {elapsed} since last watering, need {required}")
        )

    checks.append(
        Interlock(
            "time_window",
            in_window(now, limits.window_start_hour, limits.window_end_hour),
            "outside the allowed watering window",
        )
    )

    # Unknown reservoir state is treated as empty. Running a pump dry is how
    # you destroy it, and a float switch that stops answering is not evidence
    # that there is water.
    checks.append(Interlock("reservoir", reservoir_ok is True, "reservoir empty or unknown"))

    return checks


def blocked_by(checks: list[Interlock]) -> list[Interlock]:
    return [c for c in checks if not c.ok]


class Watchdog:
    """Force-stops the pump if the control loop stops petting it.

    Guards against the loop wedging (network call blocking, deadlock, an
    unhandled exception in a thread) while the pump is energised. This is the
    last line of defence *in software*; a normally-closed valve is the one in
    hardware, and it is the one that matters when power is lost entirely.
    """

    def __init__(self, timeout_seconds: float, on_timeout: Callable[[], None]):
        self.timeout = timeout_seconds
        self.on_timeout = on_timeout
        self._last_pet = time.monotonic()
        self._armed = False

    def arm(self) -> None:
        self._last_pet = time.monotonic()
        self._armed = True

    def disarm(self) -> None:
        self._armed = False

    def pet(self) -> None:
        self._last_pet = time.monotonic()

    def check(self) -> bool:
        """Call frequently. Returns True if it fired."""
        if not self._armed:
            return False
        if time.monotonic() - self._last_pet > self.timeout:
            self._armed = False
            self.on_timeout()
            return True
        return False
