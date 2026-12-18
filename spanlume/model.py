"""Wire-independent storage records and invariant checks."""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field
from typing import Any, Literal

Space = Literal["demo", "local"]
MAX_SPANS = 1024
MAX_TRACES = 12_000
MAX_BATCH = 4096
MAX_TOTAL_SPANS = 150_000
MAX_ELAPSED = 86_400_000_000_000
JS_EPOCH_LIMIT = 9_223_372_036_854_775_807
KINDS = ("unspecified", "internal", "server", "client", "producer", "consumer")
HEX = re.compile("[0-9a-f]+")
SPACE = re.compile(r"[\s\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]+")
SUSPICIOUS = re.compile(
    r"(?i)(bearer\s+\S+|(?:[?&]|^)(?:key|token|secret|password)=\S+|[\w.+-]+@[\w.-]+\.\w+)"
)


def clean(value: Any, length: int = 140, default: str = "") -> str:
    if not isinstance(value, str):
        return default
    text = SPACE.sub(" ", value[: length * 3]).strip()
    text = SUSPICIOUS.sub("[redacted]", text)
    return text.encode("utf-8", "replace").decode()[:length] or default


def valid_id(value: str, width: int) -> bool:
    return len(value) == width and bool(HEX.fullmatch(value)) and value != "0" * width


@dataclass(slots=True, frozen=True)
class Span:
    trace: str
    sid: str
    parent: str
    service: str
    name: str
    start: int
    end: int
    status: int = 0
    kind: int = 1
    version: str = ""
    attrs: dict[str, str | int | float | bool] = field(default_factory=dict)
    events: list[dict] = field(default_factory=list)
    links: list[dict] = field(default_factory=list)

    def __post_init__(self):
        if not valid_id(self.trace, 32) or not valid_id(self.sid, 16):
            raise ValueError("Invalid identifier")
        if self.parent and not valid_id(self.parent, 16):
            raise ValueError("Invalid parent identifier")
        if not 0 <= self.start <= self.end <= JS_EPOCH_LIMIT or self.duration > MAX_ELAPSED:
            raise ValueError("Invalid timestamp or duration")
        if (
            not self.name
            or not self.service
            or self.kind not in range(6)
            or self.status not in range(3)
        ):
            raise ValueError("Invalid operation, kind or status")

    @property
    def duration(self) -> int:
        return self.end - self.start

    def record(self):
        return asdict(self)

    def public(self, origin: int):
        # Express offsets in microseconds, keeping absolute nanoseconds out of JS numbers.
        return {
            **self.record(),
            "start": (self.start - origin) / 1000,
            "end": (self.end - origin) / 1000,
            "kind": KINDS[self.kind],
            "events": [
                {"offset": (e["time"] - origin) / 1000, "name": e["name"]} for e in self.events
            ],
        }
