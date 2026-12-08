import asyncio
import copy
import json
import urllib.parse
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import httpx
import pytest

import main
import worker_importacion as worker


def _config():
    return {
        "id": "local-food-shack",
        "mall_id": "mall-santiago-center",
        "nombre": "THE FOOD SHACK",
        "sftp_protocol": "API",
        "sftp_host": "https://api6.invupos.com/invuApiPos/index.php",
        "sftp_pass": "test-api-key",
        "sftp_path": "citas/viewAll",
        "constants_config": {"provider": "invupos"},
    }


def test_invupos_fetch_uses_apikey_header_and_documented_route(monkeypatch):
    captured = {}

    def fake_request(method, url, **kwargs):
        captured.update(method=method, url=url, **kwargs)
        return []

    monkeypatch.setattr(worker, "_webservice_json_request", fake_request)

    rows, source_name, rejected = worker.fetch_invupos_sales(_config())

    assert rows == []
    assert rejected == 0
    assert source_name == "InvuPOS citas/viewAll"
    assert captured["method"] == "GET"
    assert captured["headers"] == {"APIKEY": "test-api-key"}
    assert urllib.parse.parse_qs(urllib.parse.urlsplit(captured["url"]).query) == {
        "r": ["citas/viewAll"]
    }


def test_invupos_maps_nested_sale_to_msmall_contract():
    row = {
        "numeroOrden": "ORD-42",
        "estado": "FACTURADA",
        "fechaFactura": "2026-08-28T14:35:20-04:00",
        "factura": {"numero": "B0200000042", "ncf": "B0200000042"},
        "totales": {
            "subtotal": "1,000.00",
            "impuestos": "180.00",
            "total": "1,180.00",
        },
    }

    mapped = worker._map_invupos_sale(_config(), row)

    assert mapped == {
        "local_id": "local-food-shack",
        "mall_id": "mall-santiago-center",
        "fecha": "2026-08-28",
        "factura_no": "B0200000042",
        "comprobante": "B0200000042",
        "hora_transaccion": "14:35:20",
        "total_bruto": 1000.0,
        "total_impuestos": 180.0,
        "total_neto": 1180.0,
    }


def test_invupos_uses_order_as_invoice_fallback_and_ignores_cancelled_sales():
    sale = {
        "idOrden": 77,
        "status": "PAGADA",
        "created_at": "2026-08-27 20:10:00",
        "total": 590,
        "tax": 90,
    }
    cancelled = {**sale, "idOrden": 78, "estado": "ANULADA"}

    assert worker._map_invupos_sale(_config(), sale)["factura_no"] == "INVUPOS-77"
    assert worker._map_invupos_sale(_config(), sale)["total_bruto"] == 500
    assert worker._map_invupos_sale(_config(), cancelled) is None


def test_invupos_view_all_uses_close_date_and_item_totals():
    order = {
        "id": "77",
        "status": {"id": 1, "descripcion": "Cerrada"},
        "data": {
            "fecha_cita": "1795456800",
            "fecha_cierre": "1795489200",
            "numero_factura": "E320000000077",
        },
        "items": [
            {"compute": {"subtotalWithDiscounts": 500, "taxes": 90, "total": 590}},
            {"compute": {"subtotalWithDiscounts": 240, "taxes": 43.2, "total": 283.2}},
        ],
        "pagos": [{"monto": 900}],
    }

    assert worker._map_invupos_sale(_config(), order) == {
        "local_id": "local-food-shack",
        "mall_id": "mall-santiago-center",
        "fecha": "2026-11-23",
        "hora_transaccion": "23:00:00",
        "factura_no": "E320000000077",
        "comprobante": "E320000000077",
        "total_bruto": 740.0,
        "total_impuestos": 133.2,
        "total_neto": 873.2,
    }
    order["data"]["numero_factura"] = None
    assert worker._map_invupos_sale(_config(), order)["factura_no"] == "INVUPOS-77"

    order["status"] = {"id": 3, "descripcion": "Eliminada"}
    assert worker._map_invupos_sale(_config(), order) is None


def test_invupos_view_all_credit_note_keeps_negative_amounts():
    order = {
        "id": "78",
        "status": {"id": "2", "descripcion": "Nota de Credito"},
        "data": {"fecha_cierre": "1795489200", "numero_factura": "E340000000078"},
    }

    for sign in (1, -1):
        order["items"] = [
            {"compute": {"subtotalWithDiscounts": sign * 850, "taxes": sign * 153, "total": sign * 1003}},
        ]
        mapped = worker._map_invupos_sale(_config(), order)
        assert mapped["comprobante"] == "E340000000078"
        assert mapped["total_bruto"] == -850
        assert mapped["total_impuestos"] == -153
        assert mapped["total_neto"] == -1003


def test_invupos_provider_routes_through_dedicated_import(monkeypatch):
    received = []
    monkeypatch.setattr(
        worker,
        "process_invupos_api",
        lambda config, write_load_log=True: received.append((config, write_load_log)) or {"ok": True},
    )

    result = worker.process_webservice_import(_config(), write_load_log=False)

    assert result == {"ok": True}
    assert received[0][1] is False
    assert worker.api_provider_name(_config()) == "invupos"


def test_main_builds_invupos_preview_config_and_labels_virtual_file():
    request = main.RemoteRequest(
        protocolo="API",
        provider="invupos",
        host="https://api6.invupos.com/invuApiPos/index.php",
        password="test-api-key",
        ruta="citas/viewAll",
        tipo_archivo="JSON",
    )

    config = main._api_config_from_remote_request(request)
    virtual = main._list_remote_files_sync(request)

    assert config["constants_config"]["provider"] == "invupos"
    assert config["sftp_pass"] == "test-api-key"
    assert virtual["items"][0]["nombre"] == "INVUPOS_API"


def test_empty_invupos_response_still_exposes_preview_fields(monkeypatch):
    monkeypatch.setattr(main, "fetch_invupos_sales", lambda _config: ([], "InvuPOS citas/viewAll", 0))
    request = main.RemoteRequest(
        protocolo="API",
        provider="invupos",
        host="https://api6.invupos.com/invuApiPos/index.php",
        password="test-api-key",
        ruta="citas/viewAll",
        tipo_archivo="JSON",
    )

    preview = main._api_preview_rows(request)

    assert len(preview) == 1
    assert set(preview[0]) >= {
        "factura_numero",
        "fecha_venta",
        "hora_transaccion",
        "comprobante",
        "total_bruto",
        "total_impuestos",
        "total_neto",
    }
    assert preview[0]["estado_api"].startswith("Sin ventas disponibles")

    analysis = main._perform_mapping_analysis(json.dumps(preview), "INVUPOS_API", "JSON")
    assert set(analysis["csv_headers"]) >= {
        "factura_numero",
        "fecha_venta",
        "total_bruto",
        "total_impuestos",
        "total_neto",
    }
    assert analysis["suggested_mapping"]["factura_numero"]["confidence"] == 100


def test_import_manager_exposes_invupos_date_controls_and_preview():
    source = (Path(__file__).resolve().parents[1] / "components" / "ImportManager.tsx").read_text(
        encoding="utf-8"
    )

    assert '<option value="invupos">InvuPOS</option>' in source
    assert "https://api6.invupos.com/invuApiPos/index.php" in source
    assert "APIKEY de InvuPOS" in source
    assert "los rangos de varios meses se consultan mes por mes." in source.lower()
    assert "Ver vista previa" in source
    assert "No hay registros importables para el período seleccionado" in source


@pytest.fixture
def invupos_orders(monkeypatch):
    zone = ZoneInfo("America/Santo_Domingo")
    rows = []
    for order_id, day, status_id in [(1, 15, 1), (2, 16, 1), (3, 17, 2), (4, 17, 3), (5, 18, 1)]:
        rows.append({
            "id": order_id,
            "status": {"id": status_id},
            "data": {
                "fecha_cita": str(int(datetime(2026, 11, 15, 22, tzinfo=zone).timestamp())),
                "fecha_cierre": str(int(datetime(2026, 11, day, 23, tzinfo=zone).timestamp())),
                "numero_factura": f"E{34 if status_id == 2 else 32}{order_id:010d}",
            },
            "items": [{"compute": {"subtotalWithDiscounts": 850, "taxes": 153, "total": 1003}}],
        })

    def request(method, url, **kwargs):
        assert method == "GET"
        route = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)["r"][0]
        if route == "citas/viewAll":
            return rows
        assert route.startswith("citas/ordenesAllAdv/fini/")
        return {"error": False, "data": rows}

    monkeypatch.setattr(worker, "_worker_timezone", lambda: zone)
    monkeypatch.setattr(worker, "_webservice_json_request", request)
    return rows


def test_invupos_import_filters_by_closing_date_before_inserting(monkeypatch, invupos_orders):
    captured = []

    def insert(config, rows):
        captured.extend(rows)
        return len(rows), 0

    monkeypatch.setattr(worker, "_insert_studio_g_sales", insert)
    monkeypatch.setattr(worker, "run_local_risk_analysis_if_possible", lambda *args, **kwargs: None)
    config = _config()
    config["constants_config"].update({
        "_invupos_date_mode": "custom",
        "_invupos_start_date": "2026-11-16",
        "_invupos_end_date": "2026-11-17",
    })

    assert worker.process_invupos_api(config, write_load_log=False)["records_processed"] == 2
    assert [(row["fecha"], row["total_neto"]) for row in captured] == [
        ("2026-11-16", 1003), ("2026-11-17", -1003),
    ]
    rows, _, rejected = worker.fetch_invupos_sales(_config())
    assert len(rows) == 4
    assert rejected == 1


@pytest.mark.parametrize(("mode", "expected"), [
    ("today", ("2026-12-03", "2026-12-03")),
    ("yesterday", ("2026-12-02", "2026-12-02")),
    ("current_month", ("2026-12-01", "2026-12-03")),
    ("last_30_days", ("2026-11-04", "2026-12-03")),
])
def test_invupos_relative_periods_match_other_api_filters(monkeypatch, mode, expected):
    monkeypatch.setattr(worker, "_now_local", lambda: datetime(2026, 12, 3))
    assert worker._invupos_date_range({"_invupos_date_mode": mode}) == expected


def test_invupos_remote_preview_shows_filtered_sample_and_empty_state(monkeypatch, invupos_orders):
    for number in range(6, 16):
        extra = copy.deepcopy(invupos_orders[1])
        extra["data"]["numero_factura"] = f"E32{number:010d}"
        invupos_orders.append(extra)
    monkeypatch.setitem(main.app.dependency_overrides, main.require_it_or_admin_access, lambda: {})

    def disallow_insert(*args, **kwargs):
        pytest.fail("La vista previa intentó persistir ventas")

    monkeypatch.setattr(worker, "_insert_studio_g_sales", disallow_insert)
    params = {
        "protocolo": "API",
        "provider": "invupos",
        "host": _config()["sftp_host"],
        "password": "test-api-key",
        "ruta": "citas/viewAll",
        "invupos_date_mode": "custom",
        "invupos_start_date": "2026-11-16",
        "invupos_end_date": "2026-11-17",
    }
    async def preview():
        transport = httpx.ASGITransport(app=main.app)
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as client:
            response = await client.post("/api/v1/remote/test", json=params)
            assert response.status_code == 200
            return response.json()

    result = asyncio.run(preview())
    assert result["status"] == "success"
    assert result["preview"]["count"] == 12
    assert len(result["preview"]["rows"]) == 10
    assert result["preview"]["rows"][0] == {
        "fecha": "2026-11-17", "factura_no": "E340000000003", "total_neto": -1003.0,
    }
    assert all(row["fecha"] in {"2026-11-16", "2026-11-17"} for row in result["preview"]["rows"])

    params.update(invupos_start_date="2026-11-19", invupos_end_date="2026-11-19")
    result = asyncio.run(preview())
    assert result["status"] == "success"
    assert result["preview"] == {"count": 0, "rows": []}

    params.update(invupos_start_date="2026-11-20")
    result = asyncio.run(preview())
    assert result["status"] == "error"
    assert "posterior" in result["message"]
    assert "preview" not in result


def test_invupos_history_requests_one_local_calendar_month_per_call(monkeypatch):
    calls = []
    orders = [
        {
            "fecha_cierre_date": "2026-10-31 23:59:59", "pagada": "Cerrada",
            "num_cita": "NC-1", "numero_factura": "E340000000001", "total": 1215.40, "tax": 185.40,
        },
        {
            "fecha_cierre_date": "2026-11-01 00:00:00", "pagada": "Cerrada",
            "numero_factura": "E320000000001", "total": 118.0, "tax": 18.0,
        },
        {
            "fecha_cierre_date": "2026-11-30 23:59:59", "pagada": "Eliminada",
            "numero_factura": "E320000000002", "total": 118.0, "tax": 18.0,
        },
    ]

    def request(method, url, **kwargs):
        assert method == "GET"
        assert kwargs["headers"] == {"APIKEY": "test-api-key"}
        calls.append(urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)["r"][0])
        return {"error": False, "data": orders[:1] if len(calls) == 1 else orders[1:]}

    monkeypatch.setattr(worker, "_worker_timezone", lambda: ZoneInfo("America/Santo_Domingo"))
    monkeypatch.setattr(worker, "_webservice_json_request", request)
    config = _config()
    config["constants_config"].update({
        "_invupos_date_mode": "custom",
        "_invupos_start_date": "2026-10-01",
        "_invupos_end_date": "2026-11-30",
    })
    mapped, source, rejected = worker.fetch_invupos_sales(config)

    assert calls == [
        "citas/ordenesAllAdv/fini/1790827200/ffin/1793505599/tipo/all/grouping/false",
        "citas/ordenesAllAdv/fini/1793505600/ffin/1796097599/tipo/all/grouping/false",
    ]
    assert source == "InvuPOS citas/ordenesAllAdv"
    assert rejected == 1
    assert [(row["fecha"], row["factura_no"], row["total_bruto"], row["total_impuestos"], row["total_neto"]) for row in mapped] == [
        ("2026-10-31", "E340000000001", -1030.0, -185.4, -1215.4),
        ("2026-11-01", "E320000000001", 100.0, 18.0, 118.0),
    ]


def test_invupos_history_reports_provider_error_instead_of_empty_period(monkeypatch):
    monkeypatch.setattr(worker, "_webservice_json_request", lambda *args, **kwargs: {"error": True, "data": []})
    config = _config()
    config["constants_config"]["_invupos_date_mode"] = "yesterday"
    with pytest.raises(ValueError, match="lista válida de órdenes"):
        worker.fetch_invupos_sales(config)
