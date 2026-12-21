# Watering Platform — Architecture Summary

## Key finding
A $5 ADS1115 + $2 capacitive sensor ≈ $370 pro probe in accuracy (1.87% vs 1.80% RMSE). Current sensing chain is already right. Spend money on **water-delivery safety** and **repeatable builds**, not sensors.

## Control loop (deterministic — never an LLM)
1. **Read + smooth** — median of 5, power-gate sensor via MOSFET
2. **Calibrate** — raw → VWC% using per-soil-mix dry/wet curve
3. **Decide** — dual-setpoint hysteresis: water at `TRIGGER%`, stop at `REFILL%` (deadband stops pump chatter)
4. **Gate** — morning window? cooldown done? reservoir not empty? temp OK?
5. **Act** — cycle-and-soak: pulse 10–20s → soak 60–180s → re-read → repeat (max 4–6). Stops channeling/runoff.
6. **Verify** — flow sensor confirms water moved, else alert
7. **Safety** — max-run timer + watchdog + normally-closed-fail-safe always armed

## Data pipeline
MQTT (Mosquitto) → time-series DB (SQLite ≤3 plants, TimescaleDB at scale) → FastAPI → Next.js fleet dashboard → ntfy.sh alerts + Tailscale remote + Claude (explains anomalies, beside the loop).

## The 3 methods

| | M1 — Pi-HAT Cluster | M2 — Hub + ESP32 ⭐ | M3 — Zoned Manifold Drip |
|---|---|---|---|
| **Shape** | 1 Pi drives up to 4 plants via custom HAT | Pi hub + 1 ESP32 per plant/group | 1 pump + NC solenoid valve per zone |
| **Best for** | One shelf/bench; first real build | Many plants across rooms/outdoors | Dense cluster (greenhouse rack/bench) |
| **Add a plant** | Add a Pi every 4 plants | Flash ESP32 from template, auto-registers (<15 min) | Add a $3–8 valve + dripper |
| **Cost** | ~$50 + $25/plant | ~$105 hub once + $12–15/plant | ~$60 pump + $5–10/zone |
| **Pros** | Simple, no networking, local | Cheapest at scale, distributed, offline-autonomous, OTA fleet updates | One reservoir for all, lowest cost at density |
| **Cons** | Pricey past ~12 plants | More moving parts to learn | Shared pump = single point of failure |

All three share the same control loop, calibration, safety stack, and dashboard → it's one platform.

## Recommendation
**Build M1 first** (proves full stack + repeatable-build discipline on simple hardware), **then M2 as the platform** (only one where plant #20 costs $12 + 15 min). **M3 is a drop-in** for any dense cluster; coexists with M2.

## Do regardless of method
1. Submersible → **peristaltic pumps** (dry-run safe, precise)
2. Add **reservoir level sensor** (float / HC-SR04) — kills #1 failure mode
3. Implement **dual-setpoint + cycle-and-soak + cooldown**
4. **Per-soil-mix calibration** stored per plant, recheck ~90 days
5. **Version-control hardware** (`hardware/` + KiCad, tag `hw/v1.0`); provision with Ansible
6. Add **Mosquitto + ntfy.sh** now — decouples devices, enables 3 AM dry alerts

## Hardware shortlist
- **Sensors:** Catnip I2C capacitive ($13, native addr) + TCA9548A mux ($4/8 sensors); BME280 ($5) + DS18B20 soil temp ($4)
- **Pump:** Adafruit peristaltic #1150 ($25); Kamoer stepper for ±1% dosing
- **Valves:** 12V NC brass ($10–15); latching for battery nodes
- **Channel expansion:** MCP23017 + ULN2803A (16 valves/chip, chain to 128)
- **Flow/safety:** YF-S401 ($3–7), float switch, flyback diode, polyfuse
- **Compute:** Pi 5 + NVMe hub ($105); ESP32-S3 nodes ($6–8); Olimex ESP32-POE-ISO ($18) wired
