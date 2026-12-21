import asyncio
from unittest.mock import MagicMock

import pytest
from openpyxl import load_workbook

from services import cube_diagnostics as diag
from services.export_service import ExportService
from services.local_custom_fields_service import LocalCustomFieldsService, LocalCustomFieldSnapshot

DAY = "2026-12-01"
STORES = [{"id": "a", "nombre": "A"}, {"id": "b", "nombre": "B"},
          {"id": "c", "nombre": "C", "activo": False}, {"id": "d", "nombre": "D"}]
SNAP = LocalCustomFieldSnapshot([], {"zone": {"label": "Zona"}}, {})


def database(tables):
    def table(name):
        query = MagicMock()
        for method in ("select", "eq", "in_", "order", "range", "or_"):
            getattr(query, method).return_value = query
        query.execute.return_value.data = tables.get(name, [])
        return query
    db = MagicMock()
    db.table.side_effect = table
    return db


@pytest.mark.parametrize("detail,code", [
    (dict(connection_error="timeout"), "SC"),
    (dict(zero_data_reason="headers_only"), "ASD"),
    (dict(zero_data_reason="empty_file"), "ASD"),
    (dict(zero_data_reason="all_rows_rejected"), "EC"),
    (dict(reason="empty_response"), "SD"),
    (dict(duplicate_skipped=3, date_min=DAY, date_max=DAY), "DUP"),
])
def test_requires_commercial_day(detail, code):
    event = dict(detail, requested_start_date=DAY, requested_end_date=DAY)
    assert diag.classify(event) == (DAY, code)
    assert diag.classify(dict(event, probe=True)) is None
    if code != "DUP":
        assert diag.classify(dict(detail, fecha_hora=DAY)) is None


def cube(db, sales, metric="total_neto", dimension=None, end="2026-12-02"):
    return diag.daily_cube(db, LocalCustomFieldsService(db, None), "mall", STORES,
                           ["a", "b", "c"], sales, SNAP, dimension, metric, DAY, end)


def test_filters_empty_solved_and_counts():
    event = dict(local_id="a", fecha_hora=DAY, reason="empty_response",
                 requested_start_date=DAY, requested_end_date=DAY)
    db = database({"logs_carga": [event]})
    a, b = cube(db, [])["data"]
    assert a["diagnostics"]["01/12"]["code"] == "SD"
    assert b["diagnostics"]["01/12"]["code"] == "SH"
    sales = [dict(local_id="a", fecha=DAY, total_neto=19, transacciones=8)]
    result = cube(db, sales, "transacciones", "zone")
    assert result["grand_totals"]["TOTAL_FILA"] == 8
    group, a, b = result["data"]
    assert "diagnostics" not in group
    assert "01/12" not in a["diagnostics"]
    assert b["TOTAL_FILA"] == 0


@pytest.mark.parametrize("amounts,note", [([10, -10], "compensados"), ([0], "declarado")])
def test_zero_evidence(amounts, note):
    rows = [dict(local_id="a", fecha=DAY, total_neto=v, source="exporter_webservice") for v in amounts]
    db = database({"ventas": rows})
    result = cube(db, [dict(local_id="a", fecha=DAY, total_neto=0, transacciones=len(rows))])
    assert note in result["data"][0]["diagnostics"]["01/12"]["note"]


def test_distinct_years():
    result = cube(database({}), [dict(local_id="a", fecha=DAY, total_neto=15)], end="2027-12-01")
    assert result["grand_totals"]["TOTAL_FILA"] == 15
    assert result["data"][0]["diagnostics"]["01/12/2027"]["code"] == "SH"


def test_excel(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_DIAGNOSTICS", "true")
    assert not diag.enabled("MES")
    service = ExportService(database({"locales": STORES[:2]}))
    monkeypatch.setattr(service.local_custom_fields_service, "build_snapshot", lambda *a, **kw: SNAP)
    monkeypatch.setattr("services.export_service.fetch_sales_rows_keyset", lambda *a, **kw: [
        dict(local_id="a", fecha=DAY, total_neto=12, total_bruto=10, total_impuestos=2)
    ])
    ws = load_workbook(asyncio.run(service.generate_sales_cube_excel(
        DAY, DAY, "dia", "total_neto", "mall"))).active
    assert ws["B5"].value == ws["C7"].value == 12
    assert ws["B6"].value == "SH" and ws["B6"].comment


def test_trace_calendar_and_evidence_precedence(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_TRACE", "true")
    past = {"deadline": "2020-01-01T12:00:00Z", "absence_verified_at": "2020-01-02T00:00:00Z",
            "reference": "check", "history_complete": True}
    monkeypatch.setitem(STORES[0], "calendar", {DAY: past, "2026-12-02": {"deadline": "2099-01-01T00:00:00Z"}})
    a = cube(database({}), [])["data"][0]
    assert [v["code"] for v in a["diagnostics"].values()] == ["SA", "PE"]
    event = dict(local_id="a", fecha_hora=DAY, requested_start_date="2026-11-29",
                 requested_end_date="2026-12-02", received_dates=["2026-11-30"],
                 response_complete=True, estado="exito")
    a = cube(database({"logs_carga": [event]}), [])["data"][0]
    assert a["diagnostics"]["01/12"]["code"] == "FE"
    event["received_dates"] = ["2026-11-28"]
    a = cube(database({"logs_carga": [event]}), [])["data"][0]
    assert a["diagnostics"]["01/12"]["code"] == "FD"
    event["response_complete"] = False
    a = cube(database({"logs_carga": [event]}), [])["data"][0]
    assert a["diagnostics"]["01/12"]["code"] == "SH"
    a = cube(database({"logs_carga": [event]}), [dict(local_id="a", fecha=DAY, total_neto=10)])["data"][0]
    assert "01/12" not in a["diagnostics"]


def test_portal_error_requires_matching_evidence_and_clears_after_sale(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_TRACE", "true")
    event = dict(local_id="a", source="client_portal", estado="error", error_count=1,
                 records_processed=0, fecha_hora=DAY, requested_start_date=DAY,
                 requested_end_date=DAY, received_dates=[DAY])
    assert diag.classify(event) == (DAY, "EC")
    assert diag.classify(dict(event, received_dates=[])) == (DAY, "SH")
    event.update(requested_end_date="2026-12-02", insertion_error_dates=[DAY])
    db = database({"logs_carga": [event]})
    details = cube(db, [])["data"][0]["diagnostics"]
    assert details["01/12"]["code"] == "EC"
    assert details["02/12"]["code"] == "SH"
    sales = [dict(local_id="a", fecha=DAY, total_neto=10)]
    assert "01/12" not in cube(db, sales)["data"][0]["diagnostics"]
