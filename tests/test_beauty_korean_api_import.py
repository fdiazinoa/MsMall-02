from types import SimpleNamespace

import httpx
import pytest

from services import beauty_korean_service as api
import worker_importacion as worker

DAY = "2026-12-16"
CONFIG = dict(id="store", mall_id="mall", sftp_host=api.ENDPOINT, sftp_protocol="API",
              sftp_path="K-106", sftp_pass="sample-key", constants_config={"provider": "beauty_korean"})
ROW = dict(id_transaccion=123, ncf="E320000000001", fecha=DAY, tasa=1,
           totalbruto="100.00", totalimpuestos="18.00", totalneto="118.00")


def reply(rows, client="K-106"):
    return httpx.Response(200, json={"cliente": client, "ventas": rows})


@pytest.mark.parametrize("start", ["2026-12-01", DAY])
def test_auth_and_dates(monkeypatch, start):
    def get(url, **kwargs):
        assert url == "https://www.opticavillar.com/get/invoices"
        assert kwargs["headers"]["Authorization"] == "sample-key"
        assert kwargs["params"] == {"fechaInicio": start, "fechaFin": DAY}
        assert not kwargs["follow_redirects"]
        return reply([ROW, ROW])

    monkeypatch.setattr(api.httpx, "get", get)
    rows, _ = api.fetch_sales(CONFIG, start, DAY)
    assert rows == [dict(local_id="store", mall_id="mall", factura_no="BEAUTYKOREAN-123",
                         comprobante=ROW["ncf"], fecha=DAY, hora_transaccion=None,
                         total_bruto=100, total_impuestos=18, total_neto=118)]


@pytest.mark.parametrize("response", [
    reply([ROW], "other"), reply(None), reply([dict(ROW, fecha="2026-12-15")]),
    reply([dict(ROW, totalneto=None)]), reply([ROW, dict(ROW, totalneto=120)]),
    httpx.Response(200, text="sample-key"), httpx.Response(401, text="sample-key"),
    httpx.Response(302, headers={"Location": "https://example.com"}),
])
def test_invalid_response_rejected_without_leaking_key(monkeypatch, response):
    monkeypatch.setattr(api.httpx, "get", lambda *a, **kw: response)
    with pytest.raises((ValueError, RuntimeError)) as error:
        api.fetch_sales(CONFIG, DAY, DAY)
    assert "sample-key" not in str(error.value)


@pytest.mark.parametrize("patch", [dict(sftp_host="https://example.com"), dict(sftp_pass=""), dict(sftp_path=".")])
def test_invalid_config_never_sends_key(monkeypatch, patch):
    monkeypatch.setattr(api.httpx, "get", lambda *a, **kw: pytest.fail("unexpected request"))
    with pytest.raises(ValueError):
        api.fetch_sales(dict(CONFIG, **patch), DAY, DAY)


def test_preview_and_virtual_file(monkeypatch):
    import main
    monkeypatch.setattr(api.httpx, "get", lambda *a, **kw: reply([]))
    req = main.RemoteRequest(protocolo="API", host=api.ENDPOINT, usuario="", password="sample-key",
                             ruta="K-106", provider="beauty_korean")
    assert main._test_remote_connection_sync(req)["status"] == "success"
    assert main._api_preview_rows(req) == []
    assert main._list_remote_files_sync(req)["items"][0]["nombre"] == "BEAUTY_KOREAN_API"


def test_worker_replay(monkeypatch):
    monkeypatch.setattr(api.httpx, "get", lambda *a, **kw: reply([ROW]))
    monkeypatch.setattr(worker, "supabase", object())
    batches = iter([[ROW], []])
    monkeypatch.setattr(worker, "_upsert_sales_ignoring_duplicates", lambda rows: SimpleNamespace(data=next(batches)))
    config = dict(CONFIG, constants_config=dict(provider="beauty_korean", _studio_g_fecha_inicio=DAY, _studio_g_fecha_fin=DAY))
    first = worker.process_webservice_import(config, write_load_log=False)
    assert first["provider"] == "beauty_korean" and first["records_processed"] == 1
    assert worker.process_webservice_import(config, write_load_log=False)["duplicate_skipped"] == 1
