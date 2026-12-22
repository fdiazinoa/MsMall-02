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
        for method in ("select", "eq", "in_", "order", "range", "or_", "limit", "gte", "lt", "lte"):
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
    assert ws["B6"].value == "SD" and "Sin datos de ventas" in ws["B6"].comment.text
    assert "DIF" not in ws["B6"].comment.text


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


def test_reconciliation_off_and_unavailable(monkeypatch):
    db = database({})
    monkeypatch.delenv("SALES_CUBE_RECONCILIATION", raising=False)
    assert "DIF" not in cube(db, [])["legend"]
    db.rpc.assert_not_called()
    monkeypatch.setenv("SALES_CUBE_RECONCILIATION", "true")
    db.rpc.side_effect = RuntimeError("offline")
    result = cube(db, [])
    assert "no disponible" in result["reconciliation"]
    assert result["data"][0]["diagnostics"]["01/12"]["code"] == "SH"


@pytest.mark.parametrize("index,field", enumerate(["registros", "bruto", "impuestos", "neto"]))
def test_reconciliation_compact_aggregate(monkeypatch, index, field):
    monkeypatch.setenv("SALES_CUBE_RECONCILIATION", "true")
    db = database({})
    stored = [2, 10, 2, 12]
    db.rpc.return_value.execute.return_value.data = [dict(local_id="a", day=DAY, stored=stored)]
    sales = [dict(local_id="a", fecha=DAY, transacciones=2, total_bruto=10, total_impuestos=2, total_neto=12)]
    assert "01/12" not in cube(db, sales)["data"][0]["diagnostics"]
    stored[index] += 1 if index == 0 else .01
    result = cube(db, sales)
    detail = result["data"][0]["diagnostics"]["01/12"]
    assert detail["warning"] == "DIF" and field in detail["difference"]
    assert result["grand_totals"]["TOTAL_FILA"] == 12
    assert db.rpc.call_args.args[1]["p_locals"] == ["a", "b"]


def test_reconciliation_missing_and_compensated(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_RECONCILIATION", "true")
    rows = [dict(local_id="a", fecha=DAY, total_neto=n) for n in [25, -25]]
    db = database({"ventas": rows})
    zero = [2, 0, 0, 0]
    db.rpc.return_value.execute.return_value.data = [
        dict(local_id="a", day=DAY, stored=zero, received=zero, promoted=zero, differences=2),
        dict(local_id="b", day=DAY, stored=None, received=[1, 50, 1, 51], promoted=[0]*4, differences=1),
    ]
    a, b = cube(db, rows)["data"]
    detail = a["diagnostics"]["01/12"]
    assert detail["warning"] == "DIF" and "compensados" in detail["note"]
    assert a["01/12"] == 0 and "2 documento" in detail["difference"]
    assert b["diagnostics"]["01/12"]["code"] == "DIF"
    assert "-51.00" in b["diagnostics"]["01/12"]["note"]


def test_reconciliation_excel(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_DIAGNOSTICS", "true")
    monkeypatch.setenv("SALES_CUBE_RECONCILIATION", "true")
    db = database({"locales": STORES[:2]})
    db.rpc.return_value.execute.return_value.data = [
        dict(local_id="a", day=DAY, stored=[1, 10, 2, 12], row_mismatches=[[2, 1]]),
        dict(local_id="b", day=DAY, stored=[1, 15, 0, 15]),
    ]
    service = ExportService(db)
    monkeypatch.setattr(service.local_custom_fields_service, "build_snapshot", lambda *a, **kw: SNAP)
    monkeypatch.setattr("services.export_service.fetch_sales_rows_keyset", lambda *a, **kw: [
        dict(local_id="a", fecha=DAY, total_neto=12, total_bruto=10, total_impuestos=2)
    ])
    ws = load_workbook(asyncio.run(service.generate_sales_cube_excel(
        DAY, DAY, "dia", "total_neto", "mall"))).active
    assert ws["B5"].value == ws["C7"].value == 12
    assert ws["A3"].value is None
    assert ws["B5"].comment is None and ws["B5"].fill.patternType is None
    assert ws["B6"].value == "SD" and "Sin datos de ventas" in ws["B6"].comment.text
    assert "DIF" not in ws["B6"].comment.text
    db.rpc.assert_called_once()


def test_integrity_weeks_cross_year_and_include_last_day(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_RECONCILIATION", "true")
    db = database({})
    spans = []

    def query(name, args):
        assert name == "sales_cube_integrity"
        spans.append((args["p_start"], args["p_end"]))
        response = MagicMock()
        response.execute.return_value.data = [
            dict(local_id="a", day=args["p_end"], stored=[1, 5, 0, 5])
        ]
        return response

    db.rpc.side_effect = query
    result = cube(db, [], end="2027-01-01")
    assert spans == [
        ("2026-12-01", "2026-12-07"), ("2026-12-08", "2026-12-14"),
        ("2026-12-15", "2026-12-21"), ("2026-12-22", "2026-12-28"),
        ("2026-12-29", "2027-01-01"),
    ]
    assert {k for k, v in result["data"][0]["diagnostics"].items() if v["code"] == "DIF"} == {
        "07/12", "14/12", "21/12", "28/12", "01/01"
    }


def test_integrity_failing_week_never_compares_partial_totals(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_RECONCILIATION", "true")
    db = database({})
    db.rpc.return_value.execute.side_effect = [
        MagicMock(data=[dict(local_id="a", day=DAY, stored=[1, 5, 0, 5])]),
        RuntimeError("statement timeout"),
    ]
    result = cube(db, [dict(local_id="a", fecha="2026-12-08", total_neto=10)], end="2026-12-08")
    assert db.rpc.call_count == 2 and "no disponible" in result["reconciliation"]
    assert result["data"][0]["diagnostics"]["01/12"]["code"] == "SH"
    assert "08/12" not in result["data"][0]["diagnostics"]
    assert result["grand_totals"]["TOTAL_FILA"] == 10


def test_six_causes_only_in_cube_and_excel(monkeypatch):
    for flag in ("DIAGNOSTICS", "TRACE", "RECONCILIATION"):
        monkeypatch.setenv("SALES_CUBE_" + flag, "true")
    visible = ["ASD", "SC", "SD", "EC", "FE", "FD"]
    hidden = ["SH", "PE", "SA", "DUP", "DIF"]
    events = {("a", f"2026-12-{i:02d}"): {"code": code}
              for i, code in enumerate(visible + hidden[:-1], 1)}
    monkeypatch.setattr(diag, "load_events", lambda *args: events)
    db = database({"locales": STORES[:2]})
    db.rpc.return_value.execute.return_value.data = [
        dict(local_id="a", day=f"2026-12-{i:02d}", stored=[1, 1, 0, 1])
        for i in (1, 11, 12)
    ]
    sales = [dict(local_id="a", fecha="2026-12-12", total_neto=0, total_bruto=0, total_impuestos=0)]
    internal = cube(db, sales, end="2026-12-12")
    view = diag.display_cube(internal)
    assert list(view["legend"]) == visible
    assert "reconciliation" not in view
    row = view["data"][0]
    assert internal["data"][0]["diagnostics"]["01/12"]["warning"] == "DIF"
    assert [row["diagnostics"][f"{i:02d}/12"] for i in range(1, 7)] == [{"code": c} for c in visible]
    assert all(row[f"{i:02d}/12"] is None for i in range(7, 12))
    assert row["12/12"] == 0 and set(row["diagnostics"]["12/12"]) == {"note"}
    assert view["grand_totals"] == internal["grand_totals"]
    service = ExportService(db)
    monkeypatch.setattr(service.local_custom_fields_service, "build_snapshot", lambda *a, **kw: SNAP)
    monkeypatch.setattr("services.export_service.fetch_sales_cube_daily_aggregates", lambda *a, **kw: sales)
    ws = load_workbook(asyncio.run(service.generate_sales_cube_excel(
        DAY, "2026-12-12", "dia", "total_neto", "mall"))).active
    for i, code in enumerate(visible, 2):
        cell = ws.cell(5, i)
        assert cell.value == code and view["legend"][code] in cell.comment.text
        assert "DIF" not in cell.comment.text
    for i in range(8, 13):
        assert ws.cell(5, i).value == "SD"
        assert "Sin datos de ventas" in ws.cell(5, i).comment.text
        assert "DIF" not in ws.cell(5, i).comment.text
    assert ws["M5"].value == 0 and "DIF" not in ws["M5"].comment.text


@pytest.mark.parametrize("store,channel,filename,day", [
    ("f2e5b198-fee0-4829-8f71-a88c051b309e", "FTP", "agora_20261201 2200.txt", "01"),
    ("479d55eb-df8f-4dc5-b85c-1704e68ae877", "FTP", "VENTASSPORTLINE06122026.csv", "06"),
    ("5b01b376-ada8-44d3-bd26-dbe1d6a784a2", "FTP", "VENTASKIDS06122026.csv", "06"),
    ("8d0fc5bf-f733-4ad5-b255-e96332b34812", "SFTP", "VENTASKICK06122026.csv", "06"),
])
def test_agora_historical_files(monkeypatch, store, channel, filename, day):
    monkeypatch.setenv("SALES_CUBE_TRACE", "true")
    mall = diag.cube_evidence.AGORA
    event = dict(local_id=store, canal=channel, archivo=filename, fecha_hora="2027-01-01T12:00:00Z",
                 estado="error", source="worker_auto_import", zero_data_reason="headers_only",
                 records_processed=0, error_count=1)
    db = database({"logs_carga": [event]})
    key = store, "2026-12-" + day
    result = diag.load_events(db, mall, {store}, DAY, "2026-12-22", {})
    assert result[key]["code"] == "ASD" and filename in result[key]["note"]
    assert diag.load_events(db, "other", {store}, DAY, "2026-12-22", {}) == {}
    assert diag.load_events(db, mall, {store}, "2026-12-07", "2026-12-22", {}) == {}
    for change in (dict(local_id="other"), dict(archivo="ERR_" + filename), dict(probe=True),
                   dict(date_min=DAY), dict(requested_start_date=DAY), dict(records_processed=1),
                   dict(archivo=filename.replace("20261201", "20260230").replace("06122026", "31022026"))):
        assert diag.cube_evidence.filename_day(mall, dict(event, **change)) is None


def test_activity_is_not_a_business_date(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_TRACE", "true")
    events = [
        dict(local_id="a", canal="FTP", fecha_hora="2026-12-02T02:00:00Z", reason="no_new_file"),
        dict(local_id="a", canal="FTP", fecha_hora="2026-12-02T15:00:00Z",
             source="worker_auto_import", estado="error", processing_error_count=1,
             requested_start_date="2026-12-02", requested_end_date="2026-12-02",
             exception="550 Cannot create a file when that file already exists. PRIVATE_PATH"),
        dict(local_id="b", canal="FTP", fecha_hora="2026-12-01T15:00:00Z",
             post_process_action="RENOMBRAR_BACKUP", estado="error", processing_error_count=1,
             requested_start_date=DAY, requested_end_date=DAY),
    ]
    db = database({"malls": [dict(timezone="America/Santo_Domingo")], "logs_carga": events})
    view = diag.display_cube(cube(db, []))
    a, b = view["data"]
    assert "archivo nuevo" in a["diagnostics"]["01/12"]["note"]
    assert "FTP 550" in a["diagnostics"]["02/12"]["note"]
    assert "renombrado" in b["diagnostics"]["01/12"]["note"]
    assert "PRIVATE_PATH" not in str(view)
    assert a["01/12"] is a["02/12"] is b["01/12"] is None
    assert all(d["code"] == "SD" for d in a["diagnostics"].values())


def test_previous_sale_is_only_context_for_blank(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_TRACE", "true")
    view = diag.display_cube(cube(database({}), [dict(local_id="a", fecha=DAY, total_neto=10)]))
    a, b = view["data"]
    assert a["02/12"] is None and "01/12" in a["diagnostics"]["02/12"]["note"]
    assert b["diagnostics"]["02/12"]["code"] == "SD"
    assert "No hay evidencia" in b["diagnostics"]["02/12"]["note"]


def test_event_pages_bound_history_and_break_timestamp_ties():
    db = database({})
    query = db.table("logs_carga")
    db.table.side_effect = None
    db.table.return_value = query
    stamp = "2026-12-22T00:00:00+00:00"
    first = {"fecha_hora": "2026-12-01T00:00:00+00:00", "id": "old"}
    tied = [{"fecha_hora": stamp, "id": str(i)} for i in range(500, -1, -1)]
    query.execute.side_effect = [MagicMock(data=rows) for rows in (
        [first], tied[:1], tied[:500], tied[500:], [first]
    )]
    pages = list(diag._event_pages(db, "mall", {"a"}, "fecha_hora", "estado.eq.error"))
    assert pages == [tied[:500], tied[500:], [first]]
    assert "id.lt.1)" in query.or_.call_args_list[1].args[0]
    assert query.gte.call_args_list[0].args == query.lt.call_args_list[-1].args
    query.range.assert_not_called()


def test_history_only_fills_unexplained_blanks(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_TRACE", "true")
    db = database({"logs_carga": [
        dict(local_id="b", fecha_hora=DAY, requested_start_date=DAY,
             requested_end_date=DAY, zero_data_reason="headers_only")
    ]})
    db.rpc.return_value.execute.return_value.data = {
        "b": dict(previous_sale="2026-08-27", channel="MsExportador", receipt="2026-08-28")
    }
    view = diag.display_cube(cube(db, [dict(local_id="a", fecha=DAY, total_neto=0)]))
    db.rpc.assert_called_once_with("sales_cube_history", dict(
        p_mall="mall", p_locals=["b"], p_start=DAY, p_end="2026-12-02"))
    a, b = view["data"]
    assert a["01/12"] == 0 and "01/12" in a["diagnostics"]["02/12"]["note"]
    assert b["diagnostics"]["01/12"]["code"] == "ASD"
    assert b["02/12"] is None and list(view["legend"]) == list(diag.DISPLAY_CODES)
    note = b["diagnostics"]["02/12"]["note"]
    assert "27/08/2026" in note and "28/08/2026" in note and "MsExportador" in note


@pytest.mark.parametrize("info,fragment", [
    (dict(registered="2026-12-07", first_sale="2026-12-06"), "alta en MsMall del 07/12/2026"),
    (dict(remote="SFTP", first_sale="2026-12-15"), "Primera venta registrada el 15/12/2026"),
    (dict(web=False, portal=False), "Sin configuración FTP/SFTP"),
    (dict(range_start="2026-12-02", range_end="2026-12-16"), "del 02/12/2026 al 16/12/2026"),
    (dict(activity={DAY: dict(updated=392, inserted=0, received=392)}), "392 actualizaciones"),
    (dict(activity={DAY: dict(updated=0, inserted=0, received=0)}), "cero registros"),
])
def test_history_context_is_not_a_diagnosis(info, fragment):
    assert fragment in diag.cube_evidence.history_note(info, DAY)


def test_optional_history_unavailable(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_TRACE", "true")
    db = database({})
    db.rpc.side_effect = RuntimeError("missing migration")
    view = diag.display_cube(cube(db, []))
    assert all(r["01/12"] is None and r["diagnostics"]["01/12"]["code"] == "SD" for r in view["data"])


def test_sd_distinguishes_empty_response_from_missing_history(monkeypatch):
    monkeypatch.setenv("SALES_CUBE_TRACE", "true")
    monkeypatch.setenv("SALES_CUBE_DIAGNOSTICS", "true")
    db = database({"locales": STORES[:2], "logs_carga": [
        dict(local_id="a", fecha_hora=DAY, canal="API", requested_start_date=DAY,
             requested_end_date=DAY, reason="empty_response")
    ]})
    db.rpc.return_value.execute.return_value.data = {
        "b": dict(previous_sale="2026-08-27", channel="MsExportador", receipt="2026-08-28")
    }
    internal = cube(db, [], end=DAY)
    view = diag.display_cube(internal)
    assert view["legend"]["SD"] == "Sin datos de ventas"
    assert internal["data"][1]["diagnostics"]["01/12"]["code"] == "SH"
    a, b = [row["diagnostics"]["01/12"] for row in view["data"]]
    assert a["code"] == b["code"] == "SD"
    assert a["channel"] == "API" and "respuesta sin registros" in a["note"]
    assert "27/08/2026" in b["note"] and "respuesta" not in b["note"]
    service = ExportService(db)
    monkeypatch.setattr(service.local_custom_fields_service, "build_snapshot", lambda *a, **kw: SNAP)
    monkeypatch.setattr("services.export_service.fetch_sales_cube_daily_aggregates", lambda *a, **kw: [])
    ws = load_workbook(asyncio.run(service.generate_sales_cube_excel(
        DAY, DAY, "dia", "total_neto", "mall"))).active
    for cell, detail in ((ws["B5"], a), (ws["B6"], b)):
        assert cell.value == "SD" and detail["note"] in cell.comment.text
        assert "Sin datos de ventas" in cell.comment.text
