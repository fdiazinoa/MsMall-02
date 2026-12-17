"""Citrus CookieOnTop: company-scoped Bearer authentication, invoice-level sales."""
from datetime import date, timedelta
import re

import httpx

from services.invoice_mapping import map_invoice

ENDPOINT = "https://api.citrus.com.do/cookieontop/ventas"
MAX_RECORDS = 10000


def is_cookieontop_config(config):
    constants = config.get("constants_config") or config.get("constants") or {}
    provider = str(constants.get("provider") or config.get("provider") or "").lower()
    host = str(config.get("sftp_host") or config.get("host") or "").rstrip("/")
    return provider == "cookieontop" or host in {ENDPOINT, ENDPOINT.removesuffix("/ventas")}


def map_sale(config, raw):
    return map_invoice(config, raw, "CookieOnTop")


def fetch_sales(config, start, end):
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    if first > last or (last - first).days >= 366:
        raise ValueError("CookieOnTop: consulta un rango de hasta 366 dias")
    host = str(config.get("sftp_host") or config.get("host") or ENDPOINT).rstrip("/")
    if host not in {ENDPOINT, ENDPOINT.removesuffix("/ventas")}:
        raise ValueError("CookieOnTop: utiliza el endpoint HTTPS oficial de Citrus")
    token = str(config.get("sftp_pass") or config.get("password") or "").strip()
    if token.lower().startswith("bearer "):
        token = token[7:].strip()
    if not token or any(c.isspace() for c in token):
        raise ValueError("CookieOnTop: token Bearer requerido o invalido")
    tpv = str(config.get("sftp_path") or config.get("ruta_remota") or "").strip()
    if tpv == ".":
        tpv = ""
    if tpv and not re.fullmatch(r"[1-9][0-9]*", tpv):
        raise ValueError("CookieOnTop: ID TPV debe ser un entero mayor que cero")

    def query(client, lo, hi):
        params = {"fecha": lo.isoformat()} if lo == hi else {"FechaDesde": lo.isoformat(), "FechaHasta": hi.isoformat()}
        if tpv:
            params["idTpv"] = tpv
        try:
            response = client.get(ENDPOINT, params=params)
        except httpx.RequestError:
            raise RuntimeError("CookieOnTop: no se pudo conectar con Citrus; reintente mas tarde") from None
        try:
            data = response.json()
        except ValueError:
            data = None
        message = str(data.get("mensaje") or "").lower() if isinstance(data, dict) else ""
        if response.status_code == 404 and "tpv" not in message and any(s in message for s in ("no hay ventas", "no se encontraron ventas", "no existen ventas")):
            return []
        if response.status_code == 400 and "10000" in message and "registros" in message and lo < hi:
            midpoint = lo + (hi - lo) // 2
            return query(client, lo, midpoint) + query(client, midpoint + timedelta(days=1), hi)
        if response.status_code != 200:
            hints = {401: "token invalido o revocado", 404: "ventas o TPV no encontrados; revise el filtro", 429: "limite de solicitudes; reintente pasado un minuto", 400: "parametros invalidos o limite de registros; reduzca el rango", 500: "servicio Citrus no disponible; reintente mas tarde"}
            raise RuntimeError(f"CookieOnTop HTTP {response.status_code}: {hints.get(response.status_code, 'respuesta inesperada del proveedor')}")
        if not isinstance(data, list) or len(data) > MAX_RECORDS:
            raise ValueError("CookieOnTop: respuesta invalida o superior a 10000 registros")
        return data

    with httpx.Client(headers={"Authorization": f"Bearer {token}", "Accept": "application/json"}, timeout=20, follow_redirects=False) as client:
        raw_rows = query(client, first, last)
    rows = {}
    for raw in raw_rows:
        row = map_sale(config, raw)
        if not start <= row["fecha"] <= end:
            raise ValueError("CookieOnTop: el proveedor devolvio ventas fuera del periodo solicitado")
        key = row["factura_no"]
        if key in rows and rows[key] != row:
            raise ValueError("CookieOnTop: transaccion repetida con datos distintos")
        rows[key] = row
    return list(rows.values()), f"CookieOnTop {start}..{end}"
