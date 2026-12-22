import asyncio
from datetime import date
from io import BytesIO
from unittest.mock import MagicMock

import httpx
import pytest
from openpyxl import load_workbook

import main
from services import integration_monitor as monitor


def facts(**changes):
    row = dict(id="a", nombre="Test", registered="2026-08-01", remote="FTP", web=False, portal=False,
               last_event="2026-12-21T12:00:00", last_receipt="2026-12-21T12:00:00", last_sale="2026-12-20",
               channel="FTP", delivery_days=["2026-12-19", "2026-12-20", "2026-12-21"], incidents=0,
               incident_days=0, issue=None, issue_channel=None, last_issue=None, affected=None,
               no_file_count=0, duplicates_count=0)
    return {**row, **changes}


def report(**changes):
    return dict(cutoff="2026-12-22T10:15:00", zone="America/Santo_Domingo", mall="Test",
                rows=[facts(**changes), facts(id="b", nombre="Second")])


@pytest.mark.parametrize("changes,state", [
    ({}, "Operativa"),
    (dict(last_sale="2026-12-14"), "Sin ventas recientes"),
    (dict(last_sale=None, last_event=None, remote=None, channel=None, last_receipt=None), "Sin canal identificado"),
    (dict(last_sale=None, last_event=None, remote=None, web=True), "Sin ventas recientes"),
    (dict(last_sale=None, last_event=None, remote=None, portal=True), "Sin ventas recientes"),
    (dict(last_receipt=None, delivery_days=None), "En revisión"),
    (dict(incidents=380, incident_days=1, issue="Conexión"), "En revisión"),
    (dict(incidents=3, incident_days=3, last_sale=None, issue="Conexión"), "Recurrente"),
    (dict(last_receipt="2026-12-18", delivery_days=["2026-12-16","2026-12-17","2026-12-18"]), "En revisión"),
])
def test_states(changes, state):
    assert monitor.diagnose(facts(**changes), date(2026,12,22))["status"] == state


def test_shared_and_cadence():
    item = monitor.diagnose(facts(affected=18, issue="Conexión", incident_days=6, incidents=7,
                                  delivery_days=["2026-12-12","2026-12-14","2026-12-14","2026-12-19"]),
                            date(2026,12,22))
    assert item["gap"] == 1 and item["cadence"] == 3.5
    assert "18 locales" in item["reason"]


def test_routes(monkeypatch):
    db = MagicMock()
    rpc = db.rpc.return_value.execute
    rpc.return_value.data = report(nombre="=1+1")
    monkeypatch.setattr(main, "supabase", db)
    monkeypatch.setattr(main, "_get_user_mall_ids", lambda uid: ["mall"])
    access = {"role":"custom","user_id":"uid","permissions":{}}

    async def context(uid):
        return access
    monkeypatch.setattr(main, "_get_access_context", context)

    async def run():
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=main.app), base_url="http://test") as client:
            path = "/api/v1/integrations/monitor"
            assert (await client.get(path, params={"mall_id":"mall"})).status_code == 403
            access["permissions"] = {"monitor":{"view":True}}
            assert (await client.get(path, params={"mall_id":"other"})).status_code == 403
            assert (await client.post(path+"/excel?mall_id=other",json=[])).status_code == 403
            db.rpc.assert_not_called()
            response = await client.get(path+"?mall_id=mall")
            assert response.status_code == 200
            db.rpc.assert_called_once_with("integration_monitor", {"p_mall":"mall"})
            rows = response.json()["rows"]
            item = next(r for r in rows if r["id"]=="a")
            url = path+"/excel?mall_id=mall"
            file = await client.post(url,json=[item])
            assert file.status_code == 200
            ws = load_workbook(BytesIO(file.content)).active
            assert ws.max_row == 4 and ws["A4"].value == "=1+1" and ws["A4"].data_type == "s"
            assert ws["I4"].value == item["reason"]
            for invalid in ([], [item,item], [dict(item,id="other")], [dict(item,status="Recurrente")]):
                assert (await client.post(url,json=invalid)).status_code == 409
            rpc.side_effect = RuntimeError("private-message")
            failure = await client.get(path+"?mall_id=mall")
            assert failure.status_code == 503 and "private-message" not in failure.text
            db.table.assert_not_called()
    with monkeypatch.context() as ctx:
        ctx.setitem(main.app.dependency_overrides, main.get_current_user_id, lambda: "uid")
        asyncio.run(run())
