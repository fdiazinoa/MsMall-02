from datetime import datetime, timezone
from concurrent.futures import ThreadPoolExecutor

import pytest

from services import sales_trace as trace
from services import cube_diagnostics as cube
import worker_importacion as worker

A = "2026-11-01"
B = "2026-11-02"
C = "2026-11-03"


@pytest.fixture(autouse=True)
def enabled(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_TRACE", "true")


def event(**kwargs):
    return {**trace.period((A, C)), "local_id": "1", "estado": "exito",
            "received_dates": [A, C], "response_complete": True, **kwargs}


@pytest.mark.parametrize("changes,expected", [
    ({}, "FE"), ({"received_dates": ["2026-10-29"]}, "FD"),
    ({"response_complete": False}, "SH"), ({"failed_dates": [B]}, "SH"),
    ({"estado": "parcial"}, "SH"), ({"error_count": 1}, "SH"),
    ({"received_dates": [], "records_received": 0}, "SD"),
    ({"received_dates": [A, B, C]}, "SH"),
])
def test_partial_view_of_larger_request(changes, expected):
    assert dict(trace.missing_days(event(**changes), B, B)) == {B: expected}


def test_deadlines_require_explicit_verified_history():
    now = datetime(2026, 11, 4, tzinfo=timezone.utc)
    entry = {"deadline": "2026-11-05T00:00:00Z"}
    assert trace.deadline_status(entry, now)["code"] == "PE"
    entry["deadline"] = "2026-11-03T00:00:00Z"
    assert not trace.deadline_status(entry, now)
    entry.update(history_complete=True, absence_verified_at="2026-11-03T02:00:00Z", reference="audit")
    assert trace.deadline_status(entry, now)["code"] == "SA"
    for value in ("2026-11-02T03:00:00Z", "2026-11-05T00:00:00Z", "2026-11-03", None):
        assert not trace.deadline_status(dict(entry, absence_verified_at=value), now)


def test_chunk_delivery_retries_and_conflicts():
    def part(index, day):
        rows = [{"fecha_venta": day}]
        meta = dict(trace.period((A,C)), batch_id="batch", chunk_index=index, chunk_total=2, row_count=1, batch_row_count=2)
        return dict(trace.exporter(meta, rows, rows, True), local_id="1", batch_id="batch",
                    source="exporter_sync_ingest", estado="exito")
    one, two = part(1, A), part(2, C)
    for missing in ([two], [one, one], [one, dict(two, part_valid=False)],
                    [one, dict(two, batch_row_count=3)], [one, dict(two, local_id="2")]):
        assert all(not e["response_complete"] for e in trace.joined_batches(missing))
    combined, = trace.joined_batches([two, one, one])
    assert combined["records_received"] == 2
    assert dict(trace.missing_days(combined, B, B))[B] == "FE"
    assert not trace.exporter({"probe": True}, [], [], True)


def test_thread_context_reset():
    @trace.traced_import
    def fetch(day, write_load_log=False):
        trace.requested(day, day)
        trace.received([{"fecha": day}])
        return {}
    with ThreadPoolExecutor(2) as pool:
        result = list(pool.map(lambda d: fetch(d, write_load_log=False), [A, B, C]))
    assert [r["sales_trace"]["received_dates"] for r in result] == [[A], [B], [C]]
    assert trace.current() == {}


def test_manual_service_pagination_limit(monkeypatch):
    config = {"id": "1", "mall_id": "m", "sftp_protocol": "WEBSERVICE", "sftp_host": "https://example.test",
              "sftp_pass": "test", "constants_config": {"_webservice_start_date_param": "from",
              "_webservice_end_date_param": "to", "_webservice_date_mode": "yesterday", "_webservice_max_pages": 1}}
    monkeypatch.setattr(worker, "_fetch_webservice_json", lambda *a: {"data": [{"fecha": A}]})
    monkeypatch.setattr(worker, "process_file_logic", lambda *a: (0, [], {}))
    result = worker.process_webservice_import(config, write_load_log=False)["sales_trace"]
    assert result["requested_start_date"] == result["requested_end_date"]
    assert result["response_complete"] is False


def test_ftp_outside_period(monkeypatch):
    config = {"id": "1", "mall_id": "mall", "nombre": "demo", "sftp_protocol": "FTP", "file_type": "JSON",
              "mapping_config": {"fecha_venta": "fecha"},
              "constants_config": {"_ftp_date_mode": "custom", "_ftp_start_date": B, "_ftp_end_date": B}}
    _, _, stats = worker.process_file_logic(config, "test.json", '[{"fecha":"2026-11-01"}]')
    assert stats["received_dates"] == [A]
    assert dict(trace.missing_days({**stats, **trace.period((B, B))}, B, B)) == {B: "FD"}


def test_flag_off(monkeypatch):
    monkeypatch.delenv("SALES_CUBE_TRACE")
    assert not trace.period((A,B))
    assert "calendar" not in cube.store_columns(True)


def test_network_failure_is_not_an_empty_response(monkeypatch):
    def offline(config):
        trace.requested(B, B)
        raise TimeoutError()
    monkeypatch.setattr(worker, "fetch_generic_webservice_records", offline)
    result = worker.process_webservice_import({"sftp_protocol": "WEBSERVICE"}, write_load_log=False)
    assert cube.classify(result["sales_trace"]) == (B, "SC")
    assert result["sales_trace"]["response_complete"] is False
