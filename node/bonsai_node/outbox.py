"""Local durable queue for readings awaiting upload.

Local SQLite is an OUTBOX, not the source of truth. The cloud is the record;
this exists only so a network outage doesn't lose data. Rows are deleted once
the server confirms them.

`seq` is a monotonic per-device counter. The server drops anything at or below
its high-water mark, which makes retries and duplicate batches harmless -- so
this file can retry as aggressively as it likes.
"""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable


class Outbox:
    def __init__(self, path: str | Path = "data/outbox.db"):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._db = sqlite3.connect(str(self.path), check_same_thread=False)
        self._db.execute("pragma journal_mode=WAL")
        self._db.executescript(
            """
            create table if not exists pending (
              seq     integer primary key,      -- also the per-device sequence
              kind    text not null,            -- 'reading' | 'watering_event'
              payload text not null
            );
            create table if not exists meta (
              key text primary key,
              value text not null
            );
            """
        )
        self._db.commit()

    # ------------------------------------------------------------------ seq

    def _next_seq(self) -> int:
        cur = self._db.execute("select value from meta where key='seq'")
        row = cur.fetchone()
        nxt = (int(row[0]) if row else 0) + 1
        self._db.execute(
            "insert into meta(key,value) values('seq',?) on conflict(key) do update set value=excluded.value",
            (str(nxt),),
        )
        return nxt

    def sync_seq_floor(self, server_last_seq: int) -> None:
        """Never reuse a sequence the server has already accepted.

        Matters after restoring a node from backup or reflashing: without this
        the counter restarts low and every new reading is silently discarded
        by the server's replay guard.
        """
        cur = self._db.execute("select value from meta where key='seq'")
        row = cur.fetchone()
        local = int(row[0]) if row else 0
        if server_last_seq > local:
            self._db.execute(
                "insert into meta(key,value) values('seq',?) on conflict(key) do update set value=excluded.value",
                (str(server_last_seq),),
            )
            self._db.commit()

    # ---------------------------------------------------------------- write

    def add_reading(self, **fields: Any) -> int:
        seq = self._next_seq()
        payload = {"seq": seq, "ts": datetime.now(timezone.utc).isoformat(), **fields}
        self._db.execute("insert into pending(seq,kind,payload) values(?,?,?)", (seq, "reading", json.dumps(payload)))
        self._db.commit()
        return seq

    def add_watering_event(self, event: dict) -> int:
        seq = self._next_seq()
        self._db.execute(
            "insert into pending(seq,kind,payload) values(?,?,?)", (seq, "watering_event", json.dumps(event))
        )
        self._db.commit()
        return seq

    # ----------------------------------------------------------------- read

    def batch(self, limit: int = 100) -> tuple[list[dict], list[dict], list[int]]:
        rows = self._db.execute(
            "select seq, kind, payload from pending order by seq asc limit ?", (limit,)
        ).fetchall()
        readings, events, seqs = [], [], []
        for seq, kind, payload in rows:
            seqs.append(seq)
            (readings if kind == "reading" else events).append(json.loads(payload))
        return readings, events, seqs

    def confirm(self, seqs: Iterable[int]) -> None:
        seqs = list(seqs)
        if not seqs:
            return
        self._db.executemany("delete from pending where seq=?", [(s,) for s in seqs])
        self._db.commit()

    def depth(self) -> int:
        return int(self._db.execute("select count(*) from pending").fetchone()[0])

    def prune(self, keep_newest: int = 20_000) -> int:
        """Bound the queue so a long outage can't fill the SD card.

        Drops the OLDEST rows: during a long outage, recent readings are worth
        more than a month-old backlog, and the hourly rollup in the cloud is
        the long-term record anyway.
        """
        depth = self.depth()
        if depth <= keep_newest:
            return 0
        excess = depth - keep_newest
        self._db.execute("delete from pending where seq in (select seq from pending order by seq asc limit ?)", (excess,))
        self._db.commit()
        return excess
