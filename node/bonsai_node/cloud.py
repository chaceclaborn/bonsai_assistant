"""Client for the web app's /api/ingest route.

The device token is an opaque bearer credential. It is NOT a user session and
must never be sent anywhere but this endpoint over TLS.
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.request
from typing import Any, Optional

log = logging.getLogger("bonsai.cloud")


class IngestClient:
    def __init__(self, base_url: str, device_token: str, *, timeout: float = 15.0, firmware_version: str = "node-0.1"):
        self.url = base_url.rstrip("/")
        self.token = device_token
        self.timeout = timeout
        self.firmware_version = firmware_version

    def _request(self, method: str, body: Optional[dict] = None) -> Optional[dict]:
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(self.url, data=data, method=method)
        req.add_header("authorization", f"Bearer {self.token}")
        req.add_header("content-type", "application/json")
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as res:
                return json.loads(res.read().decode())
        except urllib.error.HTTPError as e:
            detail = e.read().decode(errors="replace")[:300]
            if e.code == 401:
                # Loud, because it will not fix itself: the token was revoked
                # or rotated and the node needs reprovisioning.
                log.error("ingest rejected our token (401). Device revoked or token rotated: %s", detail)
            else:
                log.warning("ingest HTTP %s: %s", e.code, detail)
            return None
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            log.info("ingest unreachable (%s) -- readings stay queued", e)
            return None

    def fetch_desired_state(self) -> Optional[dict]:
        return self._request("GET")

    def push(self, readings: list[dict], events: list[dict]) -> Optional[dict]:
        """Upload a batch. Returns the server response, or None on failure.

        A None return means the caller must NOT drop the batch from the outbox.
        """
        payload: dict[str, Any] = {"firmware_version": self.firmware_version}
        if readings:
            payload["readings"] = readings
        if events:
            payload["watering_events"] = events
        if len(payload) == 1:
            return None  # nothing to send
        return self._request("POST", payload)
