"""Node entry point.

Reads sensors, runs the local watering loop, queues readings, and uploads in
batches. Designed so that losing the network changes nothing about watering:
the control loop never consults the cloud synchronously before acting.

Configuration comes from the environment:
  BONSAI_INGEST_URL     https://<ref>.supabase.co/functions/v1/ingest
  BONSAI_DEVICE_TOKEN   the plaintext token shown once at provisioning
  BONSAI_SIMULATE       "1" to run with mock hardware (never uploads)
"""

from __future__ import annotations

import logging
import os
import signal
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))  # repo root, for hardware/

from .cloud import IngestClient
from .control import CycleAndSoak, WateringController
from .outbox import Outbox
from .safety import WateringLimits

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("bonsai.node")

READ_INTERVAL_S = 300      # 5 min. Soil moves over hours; 1 Hz was ~3 orders too fast.
UPLOAD_INTERVAL_S = 900    # 15 min
DESIRED_REFRESH_S = 600    # 10 min

_running = True


def _stop(signum, _frame):
    global _running
    log.info("signal %s -- shutting down", signum)
    _running = False


def build_hardware(simulate: bool):
    """Real drivers on the Pi, mocks on a dev box.

    IMPORTANT: readings from mock hardware are never uploaded. The cloud
    schema requires an explicit `source`, and the ingest function hardcodes
    'device' -- so the only way to keep simulated data out of the real record
    is to not send it. That is enforced here.
    """
    if simulate:
        from simulation.mock_pump import MockPumpController
        from simulation.mock_sensor import MockSoilMoistureSensor

        sensor = MockSoilMoistureSensor()
        pump = MockPumpController()
    else:
        from hardware.actuators.pump_controller import PumpController
        from hardware.sensors.soil_moisture_sensor import SoilMoistureSensor

        sensor = SoilMoistureSensor()
        pump = PumpController()
    return sensor, pump


def main() -> int:
    signal.signal(signal.SIGINT, _stop)
    signal.signal(signal.SIGTERM, _stop)

    simulate = os.environ.get("BONSAI_SIMULATE") == "1"
    url = os.environ.get("BONSAI_INGEST_URL")
    token = os.environ.get("BONSAI_DEVICE_TOKEN")

    if not simulate and (not url or not token):
        log.error("BONSAI_INGEST_URL and BONSAI_DEVICE_TOKEN are required (or set BONSAI_SIMULATE=1)")
        return 2

    sensor, pump = build_hardware(simulate)
    outbox = Outbox()
    cloud = IngestClient(url, token) if (url and token and not simulate) else None

    if simulate:
        log.warning("SIMULATE mode: using mock hardware. Nothing will be uploaded.")

    controller = WateringController(
        read_moisture=sensor.read_moisture_percent,
        pump_on=lambda: pump.start(),
        pump_off=lambda: pump.stop(),
        # No float switch wired yet. Returning None means "unknown", which the
        # interlocks treat as empty -- so watering stays blocked until a real
        # reservoir sensor is fitted or this is deliberately overridden.
        reservoir_ok=lambda: None,
        sensor_healthy=lambda: getattr(sensor, "available", True),
        limits=WateringLimits(max_run_seconds=300, cooldown_hours=24),
        cycle=CycleAndSoak(),
    )

    trigger_pct = 30.0
    watering_enabled = False
    last_upload = 0.0
    last_desired = 0.0

    if cloud:
        first = cloud.fetch_desired_state()
        if first:
            outbox.sync_seq_floor(int(first.get("last_seq") or 0))
            desired = first.get("desired_state")
            trigger_pct = controller.apply_desired_state(desired, trigger_pct)
            watering_enabled = bool(desired and desired.get("watering_enabled"))

    while _running:
        loop_start = time.monotonic()

        moisture = None
        try:
            moisture = sensor.read_moisture_percent()
        except Exception:
            log.exception("sensor read failed")

        if moisture is not None and not simulate:
            raw = None
            try:
                raw = sensor.read_raw_adc()
            except Exception:
                pass
            outbox.add_reading(moisture=moisture, raw_adc=raw)

        event = controller.tick(trigger_pct=trigger_pct, watering_enabled=watering_enabled)
        if event:
            log.info("watered: %s", event)
            if not simulate:
                outbox.add_watering_event(event)
        elif controller.state.last_block_reason:
            log.debug("not watering -- %s", controller.state.last_block_reason)

        now = time.monotonic()

        if cloud and now - last_desired >= DESIRED_REFRESH_S:
            last_desired = now
            res = cloud.fetch_desired_state()
            if res:
                desired = res.get("desired_state")
                trigger_pct = controller.apply_desired_state(desired, trigger_pct)
                watering_enabled = bool(desired and desired.get("watering_enabled"))

        if cloud and now - last_upload >= UPLOAD_INTERVAL_S:
            last_upload = now
            readings, events, seqs = outbox.batch(limit=200)
            if seqs:
                res = cloud.push(readings, events)
                if res is not None:
                    outbox.confirm(seqs)
                    log.info("uploaded %s item(s); %s still queued", len(seqs), outbox.depth())
                else:
                    dropped = outbox.prune()
                    if dropped:
                        log.warning("outbox full -- dropped %s oldest queued item(s)", dropped)

        elapsed = time.monotonic() - loop_start
        for _ in range(int(max(0.0, READ_INTERVAL_S - elapsed) / 0.5)):
            if not _running:
                break
            time.sleep(0.5)

    try:
        pump.stop()
    except Exception:
        log.exception("failed to stop pump on shutdown")
    log.info("stopped")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
