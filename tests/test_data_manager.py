"""Round-trip tests against a real SQLite database in a temp dir."""

from datetime import datetime, timedelta
from pathlib import Path

import pytest

from core.data_manager import DataManager


@pytest.fixture
def dm(tmp_path: Path) -> DataManager:
    return DataManager(db_path=str(tmp_path / "test.db"))


def test_init_creates_database_file(tmp_path: Path):
    db = tmp_path / "fresh.db"
    DataManager(db_path=str(db))
    assert db.exists()


def test_log_and_retrieve_moisture_reading(dm: DataManager):
    dm.log_moisture_reading(moisture=45.5, raw_value=15000)
    history = dm.get_moisture_history(hours=1)
    assert len(history) == 1
    assert history[0].moisture_percent == 45.5
    assert history[0].raw_value == 15000


def test_log_and_retrieve_watering_event(dm: DataManager):
    dm.log_watering_event(duration=4.2, trigger_moisture=18.0, event_type="MANUAL", notes="test")
    events = dm.get_watering_history(days=1)
    assert len(events) == 1
    assert events[0].event_type == "MANUAL"
    assert events[0].duration_seconds == 4.2
    assert events[0].notes == "test"


def test_moisture_history_filters_by_time(dm: DataManager):
    """Readings outside the time window should be excluded."""
    import sqlite3

    old_timestamp = (datetime.now() - timedelta(hours=48)).isoformat()
    with sqlite3.connect(dm.db_path) as conn:
        conn.execute(
            "INSERT INTO moisture_readings (timestamp, moisture_percent, raw_value, sensor_channel) "
            "VALUES (?, ?, ?, ?)",
            (old_timestamp, 30.0, 20000, 0),
        )

    dm.log_moisture_reading(moisture=45.0)

    recent = dm.get_moisture_history(hours=1)
    assert len(recent) == 1
    assert recent[0].moisture_percent == 45.0

    all_readings = dm.get_moisture_history(hours=72)
    assert len(all_readings) == 2


def test_journal_entry_round_trip(dm: DataManager):
    dm.add_journal_entry(
        title="Repotted Ficus",
        content="Used 1:1:1 akadama/pumice/lava mix",
        entry_type="REPOT",
        tags=["ficus", "spring"],
    )
    entries = dm.get_journal_entries()
    assert len(entries) == 1
    entry = entries[0]
    assert entry["title"] == "Repotted Ficus"
    assert entry["entry_type"] == "REPOT"
    assert entry["tags"] == ["ficus", "spring"]


def test_daily_summary_aggregates_correctly(dm: DataManager):
    for moisture in [30.0, 40.0, 50.0, 60.0]:
        dm.log_moisture_reading(moisture=moisture)
    dm.log_watering_event(duration=5.0, event_type="AUTO")
    dm.log_watering_event(duration=3.0, event_type="MANUAL")

    summary = dm.get_daily_summary()
    assert summary["readings_count"] == 4
    assert summary["moisture_avg"] == 45.0
    assert summary["moisture_min"] == 30.0
    assert summary["moisture_max"] == 60.0
    assert summary["watering_events"] == 2
    assert summary["total_water_time"] == 8.0


def test_system_event_logging(dm: DataManager):
    dm.log_system_event("STARTUP", "App started", "INFO")
    dm.log_system_event("SENSOR_FAIL", "Lost I2C", "ERROR")

    import sqlite3
    with sqlite3.connect(dm.db_path) as conn:
        rows = conn.execute("SELECT event_type, severity FROM system_events ORDER BY id").fetchall()
    assert rows == [("STARTUP", "INFO"), ("SENSOR_FAIL", "ERROR")]


def test_journal_tags_default_empty_when_omitted(dm: DataManager):
    dm.add_journal_entry(title="Note", content="No tags")
    entries = dm.get_journal_entries()
    assert entries[0]["tags"] == []


def test_get_history_returns_descending_order(dm: DataManager):
    dm.log_moisture_reading(moisture=10.0)
    dm.log_moisture_reading(moisture=20.0)
    dm.log_moisture_reading(moisture=30.0)
    history = dm.get_moisture_history(hours=1)
    timestamps = [r.timestamp for r in history]
    assert timestamps == sorted(timestamps, reverse=True)
