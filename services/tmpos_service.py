"""Chocolate House, almacén 3 de TMPos."""
from datetime import date
import re

import httpx

from services.invoice_mapping import map_invoice

PROJECT = "prj_02b03faf537d36f0b710ce07c741b2e4"
ENDPOINT = f"https://api.tmposystem.com/api/{PROJECT}/external-pos/invoices"


def is_tmpos_config(config):
    constants = config.get("constants_config") or config.get("constants") or {}
    host = config.get("sftp_host") or config.get("host") or ""
    return constants.get("provider") == "tmpos" or host.rstrip("/") == ENDPOINT


def fetch_sales(config, start, end):
    if date.fromisoformat(start) > date.fromisoformat(end):
        raise ValueError("TMPos: rango de fechas inválido")
    if str(config.get("sftp_host") or config.get("host") or "").rstrip("/") != ENDPOINT:
        raise ValueError("TMPos: endpoint de Chocolate House inválido")
    warehouse = str(config.get("sftp_path") or config.get("ruta_remota") or "").strip()
    if warehouse != "3":
        raise ValueError("TMPos: Chocolate House requiere el almacén 3")
    token = str(config.get("sftp_pass") or config.get("password") or "").strip()
    token = re.sub(r"^Bearer +", "", token, flags=re.I)
    if not re.fullmatch(r"[!-~]+", token):
        raise ValueError("TMPos: token Bearer inválido")

    params = {"fecha": start} if start == end else {"desde": start, "hasta": end}
    params["almacen"] = warehouse
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    rows = {}
    with httpx.Client(headers=headers, timeout=20, follow_redirects=False) as client:
        while True:
            try:
                response = client.get(ENDPOINT, params=params)
            except httpx.RequestError:
                raise RuntimeError("TMPos: fallo de conexión") from None
            if response.status_code != 200:
                raise RuntimeError(f"TMPos HTTP {response.status_code}")
            try:
                body = response.json()
            except ValueError:
                raise ValueError("TMPos: JSON inválido") from None
            if not isinstance(body, dict) or body.get("project_uid") != PROJECT:
                raise ValueError("TMPos: proyecto inesperado")
            data = body.get("data")
            if not isinstance(data, dict) or not isinstance(data.get("rows"), list) or "next_before_id" not in data:
                raise ValueError("TMPos: página inválida")
            for raw in data["rows"]:
                row = map_invoice(config, raw, "TMPos")
                if not start <= row["fecha"] <= end:
                    raise ValueError("TMPos: venta fuera del período solicitado")
                key = row["factura_no"]
                if key in rows and rows[key] != row:
                    raise ValueError("TMPos: transacción repetida con datos distintos")
                rows[key] = row
            cursor = data["next_before_id"]
            if cursor is None:
                break
            if type(cursor) is not int or cursor <= 0 or ("before_id" in params and cursor >= params["before_id"]):
                raise ValueError("TMPos: cursor inválido")
            params["before_id"] = cursor
    return list(rows.values()), f"TMPos almacén {warehouse} {start}..{end}"
