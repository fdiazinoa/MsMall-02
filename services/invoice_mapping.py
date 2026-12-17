from datetime import date, time
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
import re


def _fields(row, provider):
    if not isinstance(row, dict):
        raise ValueError(f"{provider}: factura invalida; se esperaba un objeto")
    return {re.sub(r"[^a-z0-9]", "", str(k).lower()): v for k, v in row.items()}


def _decimal(value, field, provider):
    try:
        number = Decimal(str(value))
        if not number.is_finite():
            raise InvalidOperation
        return number
    except (InvalidOperation, ValueError):
        raise ValueError(f"{provider}: campo {field} ausente o invalido") from None


def map_invoice(config, raw, provider):
    row = _fields(raw, provider)
    identifier = str(row.get("idtransaccion") or "")
    if not re.fullmatch(r"[1-9][0-9]*", identifier):
        raise ValueError(f"{provider}: id_transaccion ausente o invalido")
    try:
        day = date.fromisoformat(str(row.get("fecha"))).isoformat()
        hour = time.fromisoformat(str(row["hora"])).isoformat() if row.get("hora") else None
    except ValueError:
        raise ValueError(f"{provider}: fecha u hora invalida") from None
    rate = _decimal(row.get("tasa"), "tasa", provider)
    if rate <= 0:
        raise ValueError(f"{provider}: tasa debe ser mayor que cero")
    payload = {
        "local_id": config.get("id"), "mall_id": config.get("mall_id"),
        "fecha": day, "factura_no": f"{provider.upper()}-{identifier}",
        "comprobante": str(row.get("ncf") or "").strip() or None,
        "hora_transaccion": hour,
    }
    # numserie identifies a customer, never an invoice. Transaction ID is stable.
    for source, target in (("totalbruto", "total_bruto"), ("totalimpuestos", "total_impuestos"), ("totalneto", "total_neto")):
        payload[target] = float((_decimal(row.get(source), source, provider) * rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))
    return payload
