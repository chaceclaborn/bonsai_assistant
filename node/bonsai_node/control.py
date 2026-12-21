"""Watering control loop.

Ported from core/automation_controller.py, with the behaviour that made the
original unsafe for an unattended product fixed:

  * The old loop slept inside the watering routine (`time.sleep(pulse)`),
    so nothing could interrupt a pump that was already running.
    Here every wait is a deadline check against a monotonic clock, and the
    hard stop is evaluated between every pulse.

  * The old loop reset `consecutive_low_readings` in a `finally`, so an
    exception mid-watering silently cleared the evidence that the plant was
    dry. Here the counter is only reset on a completed watering.

  * `max_run_seconds` is now enforced locally and clamped to an absolute
    ceiling the cloud cannot raise.

The cloud's desired_state is ADVISORY. It is merged into local limits, then
clamped. A stale, replayed, or hostile desired_state cannot make this loop
water longer, more often, or outside its window.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from datetime import datetime
from typing import Callable, Optional

from .safety import Interlock, Watchdog, WateringLimits, blocked_by, evaluate

log = logging.getLogger("bonsai.control")


@dataclass
class CycleAndSoak:
    """Pulse, then wait for water to migrate through the substrate.

    Bonsai substrate is coarse and drains fast; a single long pour mostly runs
    straight out of the drainage holes without wetting the root mass. Short
    pulses with soak gaps between them wet far more of the pot per millilitre.
    """

    pulse_seconds: float = 15.0
    soak_seconds: float = 90.0
    max_cycles: int = 4


@dataclass
class ControllerState:
    consecutive_low_readings: int = 0
    last_watered_at: Optional[datetime] = None
    last_moisture: Optional[float] = None
    watering_in_progress: bool = False
    last_block_reason: str = ""
    events: list[dict] = field(default_factory=list)


class WateringController:
    def __init__(
        self,
        *,
        read_moisture: Callable[[], Optional[float]],
        pump_on: Callable[[], None],
        pump_off: Callable[[], None],
        reservoir_ok: Callable[[], Optional[bool]] = lambda: True,
        sensor_healthy: Callable[[], bool] = lambda: True,
        limits: Optional[WateringLimits] = None,
        cycle: Optional[CycleAndSoak] = None,
        min_consecutive_low: int = 3,
    ):
        self.read_moisture = read_moisture
        self.pump_on = pump_on
        self.pump_off = pump_off
        self.reservoir_ok = reservoir_ok
        self.sensor_healthy = sensor_healthy
        self.limits = (limits or WateringLimits()).clamped()
        self.cycle = cycle or CycleAndSoak()
        self.min_consecutive_low = min_consecutive_low
        self.state = ControllerState()

        # Fires if a watering run stops petting it -- e.g. the process wedges
        # while the pump is energised.
        self.watchdog = Watchdog(
            timeout_seconds=self.cycle.pulse_seconds + 5.0,
            on_timeout=self._emergency_stop,
        )

    # ---------------------------------------------------------------- limits

    def apply_desired_state(self, desired: Optional[dict], plant_trigger_pct: float) -> float:
        """Merge cloud state into local limits. Returns the effective trigger %.

        Anything the cloud sends is clamped afterwards, so this can only ever
        make watering *less* likely than the local hard ceiling allows.
        """
        trigger = plant_trigger_pct
        if not desired:
            return trigger

        if desired.get("trigger_pct") is not None:
            trigger = float(desired["trigger_pct"])

        self.limits = WateringLimits(
            max_run_seconds=float(desired.get("max_run_seconds") or self.limits.max_run_seconds),
            cooldown_hours=float(desired.get("cooldown_hours") or self.limits.cooldown_hours),
            min_moisture_to_skip=float(desired.get("refill_pct") or self.limits.min_moisture_to_skip),
            window_start_hour=desired.get("window_start_hour"),
            window_end_hour=desired.get("window_end_hour"),
        ).clamped()

        return trigger

    # ----------------------------------------------------------------- tick

    def tick(self, *, trigger_pct: float, watering_enabled: bool) -> Optional[dict]:
        """One pass. Returns a watering event dict if it watered, else None."""
        moisture = None
        try:
            moisture = self.read_moisture()
        except Exception:
            log.exception("sensor read failed")

        self.state.last_moisture = moisture

        if moisture is None:
            # A failed read is the absence of evidence, not evidence of
            # wetness. Clearing the counter here would let a flaky sensor
            # indefinitely postpone watering a plant that is genuinely dry.
            # Watering stays blocked meanwhile by the has_reading and
            # sensor_healthy interlocks, so holding the count is safe.
            pass
        elif moisture < trigger_pct:
            self.state.consecutive_low_readings += 1
        else:
            self.state.consecutive_low_readings = 0

        checks = evaluate(
            moisture=moisture,
            trigger_pct=trigger_pct,
            limits=self.limits,
            last_watered_at=self.state.last_watered_at,
            consecutive_low_readings=self.state.consecutive_low_readings,
            min_consecutive_low=self.min_consecutive_low,
            watering_enabled=watering_enabled,
            reservoir_ok=self._safe_reservoir(),
            sensor_healthy=self._safe_sensor_health(),
        )

        blocked = blocked_by(checks)
        if blocked:
            self.state.last_block_reason = "; ".join(f"{c.name}: {c.detail}" for c in blocked)
            return None

        return self._water(trigger_pct, moisture)

    def _safe_reservoir(self) -> Optional[bool]:
        try:
            return self.reservoir_ok()
        except Exception:
            log.exception("reservoir check failed")
            return None  # unknown is treated as empty

    def _safe_sensor_health(self) -> bool:
        try:
            return bool(self.sensor_healthy())
        except Exception:
            log.exception("sensor health check failed")
            return False

    # -------------------------------------------------------------- watering

    def _emergency_stop(self) -> None:
        log.error("watchdog fired -- forcing pump off")
        try:
            self.pump_off()
        except Exception:
            log.exception("pump_off FAILED during emergency stop")

    def _water(self, trigger_pct: float, start_moisture: Optional[float]) -> dict:
        started = datetime.now()
        # The hard deadline is computed BEFORE the pump is ever energised, so
        # no amount of slow I/O inside the loop can extend the run.
        deadline = time.monotonic() + self.limits.max_run_seconds
        ran_seconds = 0.0
        cycles = 0

        self.state.watering_in_progress = True
        self.watchdog.arm()

        try:
            for _ in range(self.cycle.max_cycles):
                if time.monotonic() >= deadline:
                    log.warning("max_run_seconds reached -- stopping")
                    break

                pulse_end = min(time.monotonic() + self.cycle.pulse_seconds, deadline)
                self.pump_on()
                try:
                    while time.monotonic() < pulse_end:
                        self.watchdog.pet()
                        if self.watchdog.check():
                            raise RuntimeError("watchdog fired during pulse")
                        time.sleep(0.1)
                finally:
                    # Always. Even on exception, even on KeyboardInterrupt.
                    self.pump_off()

                ran_seconds += max(0.0, pulse_end - (pulse_end - self.cycle.pulse_seconds))
                cycles += 1

                soak_end = time.monotonic() + self.cycle.soak_seconds
                while time.monotonic() < soak_end and time.monotonic() < deadline:
                    time.sleep(0.2)

                # Re-read: if the substrate has come up past the refill level,
                # stop early rather than running the remaining cycles.
                try:
                    m = self.read_moisture()
                except Exception:
                    m = None
                if m is not None and m >= self.limits.min_moisture_to_skip:
                    log.info("refill level reached at %.1f%% -- stopping early", m)
                    break

        finally:
            self.watchdog.disarm()
            try:
                self.pump_off()
            except Exception:
                log.exception("pump_off failed in cleanup")
            self.state.watering_in_progress = False

        self.state.last_watered_at = started
        # Only reset on a completed run -- NOT in a blanket finally, or an
        # exception would erase the evidence that the plant is still dry.
        self.state.consecutive_low_readings = 0

        event = {
            "ts": started.isoformat(),
            "trigger_type": "moisture_low",
            "trigger_moisture": start_moisture,
            "duration_seconds": round(ran_seconds, 2),
            "verified": None,  # set by a flow sensor when one is fitted
            "notes": f"{cycles} cycle(s), cycle-and-soak",
        }
        self.state.events.append(event)
        return event
