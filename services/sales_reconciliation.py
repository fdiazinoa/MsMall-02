"""Read-only evidence for daily sales cells. Never adjust the amounts displayed."""
import logging
import os
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal, ROUND_HALF_UP

FIELDS = ("registros", "bruto", "impuestos", "neto")
EMPTY = (0, 0, 0, 0)


def enabled():
    return os.getenv("SALES_CUBE_RECONCILIATION", "").lower() in ("1", "true")


def money(value):
    return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def cube_totals(sales):
    totals = defaultdict(lambda: list(EMPTY))
    for sale in sales:
        key = str(sale["local_id"]), str(sale["fecha"])[:10]
        current = totals[key]
        current[0] += sale.get("transacciones", 1)
        for i, field in enumerate(("total_bruto", "total_impuestos", "total_neto"), 1):
            current[i] += Decimal(str(sale.get(field) or 0))
    return totals


def comparison(source, target, before, after):
    changes = []
    for field, left, right in zip(FIELDS, before, after):
        if left is None or right is None:
            continue
        if field != "registros":
            left, right = money(left), money(right)
        if left != right:
            changes.append(f"{field} {left} → {right} ({right-left:+})")
    if changes:
        return f"{source} → {target} · " + ", ".join(changes)


def _daily_evidence(db, mall, ids, start, end):
    """Read disjoint weeks. Discard the entire result if any request fails."""
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    locals_ = sorted(ids)
    evidence = []
    while first <= last:
        through = min(first + timedelta(days=6), last)
        rows = db.rpc("sales_cube_integrity", {
            "p_mall": mall, "p_locals": locals_,
            "p_start": first.isoformat(), "p_end": through.isoformat(),
        }).execute().data
        if not isinstance(rows, list):
            raise ValueError("Missing financial evidence")
        evidence.extend(rows)
        first = through + timedelta(days=1)
    return evidence


def inspect_days(db, mall, ids, start, end, sales):
    try:
        evidence = _daily_evidence(db, mall, ids, start, end)
        indexed = {(r["local_id"], r["day"]): r for r in evidence}
        totals = cube_totals(sales)
        alerts = {}
        for key in indexed.keys() | totals.keys():
            item = indexed.get(key, {})
            notes = []
            for declared, actual in item.get("row_mismatches") or []:
                notes.append(f"Lote diario · registros declarados {declared} → recibidos {actual} ({actual-declared:+})")
            if item.get("differences"):
                notes.append(f"MsExportador · {item['differences']} documento(s) con diferencias")
                notes.append(comparison("Recibido", "Guardado", item["received"], item["promoted"]))
            notes.append(comparison("Guardado", "Cubo", item.get("stored") or EMPTY, totals.get(key, EMPTY)))
            if message := " · ".join(filter(None, notes)):
                alerts[key] = message
        comparable = sum(item.get("received") is not None for item in evidence)
        return alerts, comparable
    except Exception:
        logging.getLogger(__name__).warning("Conciliación no disponible para mall %s", mall)
        return None
