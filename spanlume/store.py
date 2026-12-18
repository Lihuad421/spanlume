"""Transactional append-only span storage and versioned investigations."""

from __future__ import annotations

import json
import sqlite3
import time
from collections import defaultdict
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import uuid4

from .model import MAX_SPANS, MAX_TOTAL_SPANS, MAX_TRACES, Space, Span
from .replay import Trace

SCHEMA = """
CREATE TABLE IF NOT EXISTS state (
 space TEXT PRIMARY KEY CHECK(space IN ('local','demo')),
 revision INTEGER NOT NULL DEFAULT 0,
 batches INTEGER NOT NULL DEFAULT 0,
 inserted INTEGER NOT NULL DEFAULT 0,
 duplicates INTEGER NOT NULL DEFAULT 0,
 rejected INTEGER NOT NULL DEFAULT 0,
 last_write INTEGER
);
INSERT OR IGNORE INTO state(space) VALUES ('local'), ('demo');
CREATE TABLE IF NOT EXISTS spans (
 space TEXT NOT NULL REFERENCES state(space),
 tid TEXT NOT NULL, sid TEXT NOT NULL,
 service TEXT NOT NULL, name TEXT NOT NULL, item TEXT NOT NULL,
 PRIMARY KEY(space,tid,sid)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS by_service ON spans(space,service,tid);
CREATE TABLE IF NOT EXISTS traces (
 space TEXT NOT NULL REFERENCES state(space),
 tid TEXT NOT NULL, first_ns INTEGER NOT NULL, duration INTEGER NOT NULL,
 operation TEXT NOT NULL, service TEXT NOT NULL, release TEXT NOT NULL,
 size INTEGER NOT NULL, errors INTEGER NOT NULL, eligible INTEGER NOT NULL,
 summary TEXT NOT NULL,
 PRIMARY KEY(space,tid)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS recency ON traces(space,first_ns DESC,tid);
CREATE INDEX IF NOT EXISTS latency ON traces(space,duration DESC,tid);
CREATE INDEX IF NOT EXISTS operations ON traces(space,operation,release,first_ns DESC);
CREATE TABLE IF NOT EXISTS notebooks (
 space TEXT NOT NULL, note_id TEXT NOT NULL, tid TEXT NOT NULL,
 revision INTEGER NOT NULL, updated INTEGER NOT NULL, content TEXT NOT NULL,
 PRIMARY KEY(space,note_id,revision),
 FOREIGN KEY(space,tid) REFERENCES traces(space,tid)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS by_trace ON notebooks(space,tid,updated DESC);
PRAGMA user_version=1;
"""

SAMPLE_TRACES = 480
SAMPLE_SPANS = 10000


def dump(value: Any) -> str:
    return json.dumps(
        value, separators=(",", ":"), sort_keys=True, ensure_ascii=False, allow_nan=False
    )


def read_span(row) -> Span:
    return Span(**json.loads(row["item"]))


def read_trace(db, space, tid):
    stored = db.execute("SELECT item FROM spans WHERE space=? AND tid=?", (space, tid)).fetchall()
    if not stored:
        raise KeyError("trace")
    return Trace([read_span(row) for row in stored])


@dataclass(slots=True)
class Receipt:
    inserted: int = 0
    duplicates: int = 0
    rejected: int = 0
    traces: int = 0
    revision: int = 0


@dataclass(frozen=True, slots=True)
class Filter:
    space: Space
    query: str = ""
    service: str = ""
    operation: str = ""
    release: str = ""
    outcome: str = "all"
    minimum: int = 0  # microseconds
    after: int = 0  # UTC milliseconds
    before: int = 0

    def sql(self):
        parts = ["t.space=?"]
        args: list[Any] = [self.space]
        if self.service:
            parts.append(
                "EXISTS (SELECT 1 FROM spans s WHERE s.space=t.space AND s.tid=t.tid AND s.service=?)"
            )
            args.append(self.service)
        if self.operation:
            parts.append("t.operation=?")
            args.append(self.operation)
        if self.release:
            parts.append("t.release=?")
            args.append(self.release)
        if self.query.strip():
            parts.append("""(instr(lower(t.tid),lower(?)) OR EXISTS (
             SELECT 1 FROM spans s WHERE s.space=t.space AND s.tid=t.tid
             AND (instr(lower(s.name),lower(?)) OR instr(lower(s.service),lower(?)))))""")
            args.extend([self.query.strip()] * 3)
        if self.outcome == "error":
            parts.append("t.errors>0")
        if self.outcome == "ok":
            parts.append("t.errors=0")
        if self.outcome == "invalid":
            parts.append("t.eligible=0")
        if self.outcome == "replay":
            parts.append("t.eligible=1")
        if self.minimum:
            parts.append("t.duration>=?")
            args.append(self.minimum * 1000)
        if self.after:
            parts.append("t.first_ns>=?")
            args.append(self.after * 1_000_000)
        if self.before:
            parts.append("t.first_ns<?")
            args.append(self.before * 1_000_000)
        return " AND ".join(parts), args


@dataclass(slots=True)
class Sample:
    traces: list[Trace]
    matched: int
    revision: int


class Changed(Exception):
    def __init__(self, latest: int):
        self.latest = latest
        super().__init__("This version has changed")


def write_trace(db, space, t: Trace):
    vals = (
        space,
        t.id,
        t.origin,
        t.elapsed,
        t.root.name,
        t.root.service,
        t.root.version,
        len(t.by),
        t.error_count,
        int(t.eligible),
        dump(t.summary()),
    )
    db.execute(
        """INSERT INTO traces VALUES(?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(space,tid) DO UPDATE SET
       first_ns=excluded.first_ns, duration=excluded.duration, operation=excluded.operation,
       service=excluded.service, release=excluded.release, size=excluded.size,
       errors=excluded.errors, eligible=excluded.eligible, summary=excluded.summary""",
        vals,
    )


class Store:
    def __init__(self, path: Path):
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            if db.execute("PRAGMA user_version").fetchone()[0] not in (0, 1):
                raise RuntimeError("Unsupported database schema")
            db.execute("PRAGMA journal_mode=WAL")
            db.executescript(SCHEMA)

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=5, isolation_level=None)
        try:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            yield db
        finally:
            db.close()

    @contextmanager
    def transaction(self, write=False):
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            try:
                yield db
                db.commit()
            except BaseException:
                db.rollback()
                raise

    def ingest(self, space: Space, spans: list[Span], rejected: int = 0) -> Receipt:
        """Idempotent by (workspace, trace, span). The first observation wins."""
        grouped = defaultdict(list)
        for span in spans:
            grouped[span.trace].append(span)
        receipt = Receipt(rejected=rejected)
        with self.transaction(write=True) as db:
            info = db.execute("SELECT * FROM state WHERE space=?", (space,)).fetchone()
            if info is None:
                raise ValueError("Unknown space")
            receipt.revision = info["revision"]
            if not spans and not rejected:
                return receipt
            size = db.execute("SELECT count(*) FROM traces WHERE space=?", (space,)).fetchone()[0]
            for tid, group in grouped.items():
                old = {
                    row["sid"]: row["item"]
                    for row in db.execute(
                        "SELECT sid,item FROM spans WHERE space=? AND tid=?", (space, tid)
                    )
                }
                if not old and size >= MAX_TRACES:
                    receipt.rejected += len(group)
                    continue
                added = []
                existing = bool(old)
                for span in group:
                    text = dump(span.record())
                    if span.sid in old:
                        if old[span.sid] == text:
                            receipt.duplicates += 1
                        else:
                            receipt.rejected += 1
                        continue
                    if len(old) >= MAX_SPANS or info["inserted"] + receipt.inserted >= MAX_TOTAL_SPANS:
                        receipt.rejected += 1
                        continue
                    old[span.sid] = text
                    added.append((space, tid, span.sid, span.service, span.name, text))
                    receipt.inserted += 1
                if not added:
                    continue
                if not existing:
                    size += 1
                db.executemany("INSERT INTO spans VALUES(?,?,?,?,?,?)", added)
                write_trace(db, space, Trace([Span(**json.loads(item)) for item in old.values()]))
                receipt.traces += 1
            receipt.revision += 1
            db.execute(
                """UPDATE state SET revision=?, batches=batches+1, inserted=inserted+?,
                duplicates=duplicates+?,rejected=rejected+?,last_write=? WHERE space=?""",
                (
                    receipt.revision,
                    receipt.inserted,
                    receipt.duplicates,
                    receipt.rejected,
                    time.time_ns() // 1_000_000,
                    space,
                ),
            )
        return receipt

    def revision(self, space: Space) -> int:
        with self.connect() as db:
            return db.execute("SELECT revision FROM state WHERE space=?", (space,)).fetchone()[0]

    def info(self, space: Space):
        with self.transaction() as db:
            state = dict(db.execute("SELECT * FROM state WHERE space=?", (space,)).fetchone())
            t = db.execute(
                """SELECT count(*) AS traces,coalesce(sum(eligible),0) AS replayable,
                min(first_ns) AS first,max(first_ns) AS last FROM traces WHERE space=?""",
                (space,),
            ).fetchone()

            def choices(field, table):
                return [
                    r[0]
                    for r in db.execute(
                        f"SELECT DISTINCT {field} FROM {table} WHERE space=? AND {field}<>'' ORDER BY 1 LIMIT 512",
                        (space,),
                    )
                ]

            return {
                **state,
                "count": t["traces"],
                "eligible": t["replayable"],
                "start": t["first"] // 1_000_000 if t["first"] is not None else None,
                "end": t["last"] // 1_000_000 if t["last"] is not None else None,
                "services": choices("service", "spans"),
                "operations": choices("operation", "traces"),
                "releases": choices("release", "traces"),
                "limits": {"traces": MAX_TRACES, "spans": MAX_TOTAL_SPANS, "traceSize": MAX_SPANS},
            }

    def browse(self, filters: Filter, order: str = "recent", limit: int = 40, offset: int = 0):
        sort = {
            "recent": "t.first_ns DESC",
            "slow": "t.duration DESC",
            "errors": "t.errors DESC,t.duration DESC",
        }[order]
        where, args = filters.sql()
        with self.transaction() as db:
            revision = db.execute(
                "SELECT revision FROM state WHERE space=?", (filters.space,)
            ).fetchone()[0]
            matched = db.execute("SELECT count(*) FROM traces t WHERE " + where, args).fetchone()[0]
            rows = db.execute(
                "SELECT summary FROM traces t WHERE "
                + where
                + f" ORDER BY {sort},t.tid LIMIT ? OFFSET ?",
                [*args, limit, offset],
            )
            return {"matched": matched, "revision": revision, "rows": [json.loads(r[0]) for r in rows]}

    def get(self, space: Space, tid: str) -> Trace:
        with self.transaction() as db:
            return read_trace(db, space, tid)

    def sample(self, filters: Filter) -> Sample:
        where, args = filters.sql()
        with self.transaction() as db:
            space = filters.space
            rev = db.execute("SELECT revision FROM state WHERE space=?", (space,)).fetchone()[0]
            matched = db.execute("SELECT count(*) FROM traces t WHERE " + where, args).fetchone()[0]
            candidates = db.execute(
                "SELECT tid,size FROM traces t WHERE " + where + " ORDER BY first_ns DESC,tid LIMIT ?",
                [*args, SAMPLE_TRACES],
            )
            tids = []
            amount = 0
            for row in candidates:
                amount += row["size"]
                if amount > SAMPLE_SPANS:
                    break
                tids.append(row["tid"])
            if not tids:
                return Sample([], matched, rev)
            placeholders = ",".join("?" for _ in tids)
            rows = db.execute(
                f"SELECT tid,item FROM spans WHERE space=? AND tid IN ({placeholders})", [space, *tids]
            ).fetchall()
        grouped = defaultdict(list)
        for row in rows:
            grouped[row["tid"]].append(read_span(row))
        return Sample([Trace(grouped[tid]) for tid in tids], matched, rev)

    def note(self, space: Space, tid: str, content: dict, note_id: str = "", expected: int = 0):
        ident = note_id or uuid4().hex
        with self.transaction(write=True) as db:
            head = db.execute(
                """SELECT revision,tid FROM notebooks WHERE space=? AND note_id=?
              ORDER BY revision DESC LIMIT 1""",
                (space, ident),
            ).fetchone()
            if note_id and not head:
                raise KeyError("note")
            actual = head["revision"] if head else 0
            if expected != actual:
                raise Changed(actual)
            if head and head["tid"] != tid:
                raise ValueError("Trace identity cannot be changed")
            trace = read_trace(db, space, tid)
            if content.get("sid") and content["sid"] not in trace.by:
                raise KeyError("span")
            now = time.time_ns() // 1_000_000
            db.execute(
                "INSERT INTO notebooks VALUES(?,?,?,?,?,?)",
                (space, ident, tid, actual + 1, now, dump(content)),
            )
            db.execute("UPDATE state SET revision=revision+1 WHERE space=?", (space,))
        return {**content, "id": ident, "trace": tid, "revision": actual + 1, "updated": now}

    def notes(self, space: Space, note_id: str = "", tid: str = ""):
        if note_id:
            sql = (
                "SELECT * FROM notebooks WHERE space=? AND note_id=? ORDER BY revision DESC LIMIT 100"
            )
            args = [space, note_id]
        else:
            sql = """SELECT * FROM notebooks n WHERE n.space=? AND
              n.revision=(SELECT max(x.revision) FROM notebooks x WHERE x.space=n.space AND x.note_id=n.note_id)"""
            args = [space]
            if tid:
                sql += " AND n.tid=?"
                args.append(tid)
            sql += " ORDER BY updated DESC,note_id LIMIT 200"
        with self.transaction() as db:
            return [
                {
                    **json.loads(r["content"]),
                    "id": r["note_id"],
                    "trace": r["tid"],
                    "revision": r["revision"],
                    "updated": r["updated"],
                }
                for r in db.execute(sql, args)
            ]
