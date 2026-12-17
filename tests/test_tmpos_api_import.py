from types import SimpleNamespace

import httpx
import pytest

from services import tmpos_service as api
import worker_importacion as worker

DAY = '2026-12-11'
CONFIG = dict(id='store', mall_id='mall', sftp_host=api.ENDPOINT, sftp_protocol='API',
              sftp_path='3', sftp_pass='sample-secret', constants_config={'provider': 'tmpos'})
ROW = dict(ID_TRANSACCION=20, NCF='', NUMSERIE=None, FECHA=DAY, HORA='21:37',
           TASA=1, TOTALBRUTO=100, TOTALIMPUESTOS=18, TOTALNETO=118)


def mock_api(monkeypatch, handler):
    client = httpx.Client
    monkeypatch.setattr(api.httpx, 'Client', lambda **kw: client(transport=httpx.MockTransport(handler), **kw))


def page(rows, cursor=None):
    return httpx.Response(200, json={'project_uid': api.PROJECT, 'data': {'rows': rows, 'next_before_id': cursor}})


def test_history_follows_cursor_and_maps_invoices(monkeypatch):
    def handler(request):
        assert request.headers['Authorization'] == 'Bearer sample-secret'
        assert str(request.url).split('?')[0] == api.ENDPOINT
        params = dict(request.url.params)
        cursor = params.pop('before_id', None)
        assert params == {'desde': '2026-12-01', 'hasta': DAY, 'almacen': '3'}
        if not cursor:
            return page([ROW, ROW], 20)
        assert cursor == '20'
        return page([dict(ROW, ID_TRANSACCION=19, HORA='20:05:30')])

    mock_api(monkeypatch, handler)
    rows, _ = api.fetch_sales(CONFIG, '2026-12-01', DAY)
    assert [r['factura_no'] for r in rows] == ['TMPOS-20', 'TMPOS-19']
    assert rows[0] == dict(local_id='store', mall_id='mall', fecha=DAY, hora_transaccion='21:37:00',
                           factura_no='TMPOS-20', comprobante=None, total_bruto=100,
                           total_impuestos=18, total_neto=118)


def test_day_and_worker_replay(monkeypatch):
    def handler(request):
        assert dict(request.url.params) == {'fecha': DAY, 'almacen': '3'}
        return page([ROW])

    mock_api(monkeypatch, handler)
    monkeypatch.setattr(worker, 'supabase', object())
    batches = iter([[ROW], []])
    monkeypatch.setattr(worker, '_upsert_sales_ignoring_duplicates', lambda rows: SimpleNamespace(data=next(batches)))
    config = dict(CONFIG, constants_config=dict(provider='tmpos', _studio_g_fecha_inicio=DAY, _studio_g_fecha_fin=DAY))
    first = worker.process_webservice_import(config, write_load_log=False)
    assert first['provider'] == 'tmpos' and first['records_processed'] == 1
    assert worker.process_webservice_import(config, write_load_log=False)['duplicate_skipped'] == 1


@pytest.mark.parametrize('response', [
    page([ROW], 20), page([dict(ROW, FECHA='2026-12-10')]), page([dict(ROW, TOTALNETO=None)]),
    page([ROW, dict(ROW, TOTALNETO=120)]), page(None),
    httpx.Response(200, json={'project_uid': 'other', 'data': {'rows': []}}),
    httpx.Response(401, text='sample-secret'), httpx.Response(302, headers={'Location': 'https://example.com'}),
])
def test_rejects_invalid_or_incomplete_data(monkeypatch, response):
    mock_api(monkeypatch, lambda request: response)
    with pytest.raises((RuntimeError, ValueError)) as error:
        api.fetch_sales(CONFIG, DAY, DAY)
    assert 'sample-secret' not in str(error.value)


@pytest.mark.parametrize('patch', [dict(sftp_path='2'), dict(sftp_host='https://example.com'), dict(sftp_pass='')])
def test_invalid_config_never_sends_token(monkeypatch, patch):
    mock_api(monkeypatch, lambda request: pytest.fail('unexpected request'))
    with pytest.raises(ValueError):
        api.fetch_sales(dict(CONFIG, **patch), DAY, DAY)


def test_connection_preview_and_virtual_file(monkeypatch):
    import main
    mock_api(monkeypatch, lambda request: page([]))
    req = main.RemoteRequest(protocolo='API', host=api.ENDPOINT, usuario='', password='sample-secret',
                             ruta='3', provider='tmpos')
    assert main._test_remote_connection_sync(req)['status'] == 'success'
    assert main._api_preview_rows(req) == []
    assert main._list_remote_files_sync(req)['items'][0]['nombre'] == 'TMPOS_API'
