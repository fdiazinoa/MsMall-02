"""Beauty Korean invoices from the Optica Villar API."""
from datetime import date
import re

import httpx

from services.invoice_mapping import map_invoice

ENDPOINT = "https://www.opticavillar.com/get/invoices"


def is_beauty_korean_config(config):
    constants = config.get("constants_config") or config.get("constants") or {}
    host = config.get("sftp_host") or config.get("host") or ""
    return constants.get("provider") == "beauty_korean" or host.rstrip("/") == ENDPOINT


def fetch_sales(config, start, end):
    if date.fromisoformat(start) > date.fromisoformat(end):
        raise ValueError("Beauty Korean: rango inválido")
    host = config.get("sftp_host") or config.get("host") or ""
    if host.rstrip("/") != ENDPOINT:
        raise ValueError("Beauty Korean: endpoint inválido")
    client_id = str(config.get("sftp_path") or config.get("ruta_remota") or "").strip()
    if not client_id or client_id == ".":
        raise ValueError("Beauty Korean: falta el código de cliente externo")
    key = str(config.get("sftp_pass") or config.get("password") or "").strip()
    if not re.fullmatch(r"[!-~]+", key):
        raise ValueError("Beauty Korean: API key inválida")
    try:
        response = httpx.get(
            ENDPOINT, params={"fechaInicio": start, "fechaFin": end},
            headers={"Authorization": key, "Accept": "application/json"},
            timeout=30, follow_redirects=False,
        )
    except httpx.RequestError:
        raise RuntimeError("Beauty Korean: fallo de conexión") from None
    if response.status_code != 200:
        raise RuntimeError(f"Beauty Korean HTTP {response.status_code}")
    try:
        body = response.json()
    except ValueError:
        raise ValueError("Beauty Korean: JSON inválido") from None
    if not isinstance(body, dict) or not isinstance(body.get("ventas"), list):
        raise ValueError("Beauty Korean: respuesta de ventas inválida")
    if body.get("cliente") != client_id:
        raise ValueError("Beauty Korean: el cliente devuelto no coincide con el configurado")
    rows = {}
    for raw in body["ventas"]:
        row = map_invoice(config, raw, "BeautyKorean")
        if not start <= row["fecha"] <= end:
            raise ValueError("Beauty Korean: venta fuera del período solicitado")
        invoice = row["factura_no"]
        if invoice in rows and rows[invoice] != row:
            raise ValueError("Beauty Korean: transacción repetida con datos distintos")
        rows[invoice] = row
    return list(rows.values()), f"Beauty Korean {start}..{end}"
