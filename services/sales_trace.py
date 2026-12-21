"""Commercial dates are evidence, independent of log timestamps and sales totals."""
import json
import os
from urllib.error import HTTPError, URLError
from contextvars import ContextVar
from datetime import date, datetime, timedelta
from functools import wraps

_current = ContextVar("sales_trace", default=None)


def enabled():
    return os.getenv("SALES_CUBE_TRACE", "").lower() in ("1", "true")


def iso(value):
    try:
        return date.fromisoformat(str(value)).isoformat()
    except (ValueError, TypeError):
        return None


def period(bounds):
    if not enabled() or not bounds:
        return {}
    start, end = map(iso, bounds)
    if not start or not end or start > end:
        return {}
    return {"requested_start_date": start, "requested_end_date": end}


def requested(start, end):
    if _current.get() is not None:
        _current.get().update(period((start, end)))


def capture(**fields):
    if _current.get() is not None:
        _current.get().update(fields)


def received(rows, complete=True):
    if _current.get() is None:
        return
    dates = {iso(r.get("fecha")) if isinstance(r, dict) else None for r in rows}
    capture(received_dates=sorted(dates - {None}), records_received=len(rows),
            response_complete=bool(complete and None not in dates))


def failure(exc):
    if _current.get() is None:
        return
    if "records_received" not in current() and isinstance(exc, (ConnectionError, TimeoutError, URLError)) and not isinstance(exc, HTTPError):
        capture(connection_error=type(exc).__name__)
    capture(response_complete=False)


def traced_import(fn):
    """Isolate concurrent imports, including manual jobs executed in a thread."""
    @wraps(fn)
    def run(*args, **kwargs):
        if not enabled():
            return fn(*args, **kwargs)
        trace = {}
        token = _current.set(trace)
        try:
            result = fn(*args, **kwargs)
            if isinstance(result, dict) and not kwargs.get("write_load_log", True):
                result["sales_trace"] = trace
            return result
        finally:
            _current.reset(token)
    return run


def current():
    return _current.get() or {}


def exporter(meta, rows, normalized, success):
    if not enabled() or meta.get("probe"):
        return {}
    data = period((meta.get("requested_start_date"), meta.get("requested_end_date")))
    dates = {iso(row.get("fecha_venta")) for row in normalized}
    data.update(received_dates=sorted(dates - {None}), records_received=len(rows))
    for field in ("chunk_index", "chunk_total", "row_count", "batch_row_count"):
        value = meta.get(field)
        if type(value) is int and 0 <= value <= 2147483647:
            data[field] = value
    data["part_valid"] = bool(meta.get("batch_id") and success and None not in dates and len(normalized) == len(rows)
                              and data.get("row_count") == len(rows))
    data["response_complete"] = (data["part_valid"] and data.get("chunk_total") == 1
                                 and data.get("chunk_index") == 1 and data.get("batch_row_count") == len(rows))
    return data


def joined_batches(events):
    """Input is newest first. A repeated part never counts twice."""
    groups = {}
    for event in events:
        if event.get("source") == "exporter_sync_ingest" and event.get("batch_id"):
            key = event["local_id"], event["batch_id"]
            groups.setdefault(key, []).append(event)
    for event in events:
        key = event["local_id"], event.get("batch_id")
        if event.get("source") != "exporter_sync_ingest" or key not in groups:
            yield event
            continue
        parts = groups[key]
        if event is not parts[0]:
            continue
        unique = {}
        for part in parts:
            unique.setdefault(part.get("chunk_index"), part)
        total = event.get("chunk_total")
        consistent = (type(total) is int and 0 < total == len(unique)
                      and set(unique) == set(range(1, total + 1))
                      and all(p.get("part_valid") is True and all(
                          p.get(field) == event.get(field) for field in (
                              "requested_start_date", "requested_end_date", "chunk_total", "batch_row_count"
                          )) for p in unique.values()))
        if consistent:
            size = sum(p["records_received"] for p in unique.values())
            dates = sorted({d for p in unique.values() for d in p["received_dates"]})
            yield dict(event, response_complete=size == event.get("batch_row_count"),
                       records_received=size, received_dates=dates)
        else:
            yield dict(event, response_complete=False)


def missing_days(event, start, end):
    """Classify only the requested intersection, considering the full response."""
    first = iso(event.get("requested_start_date"))
    last = iso(event.get("requested_end_date"))
    if not first or not last or first > last or event.get("probe"):
        return
    received = set(event.get("received_dates") or [])
    complete = (event.get("response_complete") is True and not event.get("error_count")
                and not event.get("failed_dates") and event.get("estado") == "exito")
    inside = any(first <= d <= last for d in received)
    day = date.fromisoformat(max(start, first))
    stop = date.fromisoformat(min(end, last))
    while day <= stop:
        label = day.isoformat()
        code = "SH"
        if label not in received and complete:
            if received:
                code = "FE" if inside else "FD"
            elif event.get("records_received") == 0:
                code = "SD"
        elif (first == last and received and not inside and event.get("outside_period")
              and not event.get("processing_error_count") and not event.get("rows_rejected")):
            code = "FD"
        yield label, code
        if day == stop:
            break
        day += timedelta(days=1)


def calendar_entries(value):
    try:
        entries = json.loads(value) if isinstance(value, str) else value
    except ValueError:
        return {}
    return entries if isinstance(entries, dict) else {}


def deadline_status(entry, now):
    """Only an explicit, dated confirmation of complete history supports SA."""
    if not isinstance(entry, dict):
        return None
    try:
        deadline = datetime.fromisoformat(entry["deadline"].replace("Z", "+00:00"))
        if now < deadline:
            return {"code": "PE", "deadline": deadline.isoformat()}
        checked = datetime.fromisoformat(entry["absence_verified_at"].replace("Z", "+00:00"))
        if deadline <= checked <= now and entry.get("history_complete") is True and str(entry.get("reference") or "").strip():
            return {"code": "SA", "at": checked.isoformat(), "deadline": deadline.isoformat()}
    except (AttributeError, KeyError, TypeError, ValueError):
        return None
