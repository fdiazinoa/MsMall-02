"""Read-only mall snapshot. Classifications are review signals, never delivery obligations."""
from datetime import date, datetime
from io import BytesIO
from statistics import median

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

STATES = ("Recurrente", "Sin canal identificado", "Sin ventas recientes", "En revisión", "Operativa")
ACTIONS = {
    "Conexión": "Contrastar la última comunicación con el siguiente intento del canal.",
    "Archivo vacío": "Revisar si el archivo de origen contiene filas de ventas.",
    "Filas rechazadas": "Contrastar las columnas y el formato con el mapeo del local.",
    "Conflicto FTP 550": "Comparar el archivo de destino con los respaldos y las filas ya guardadas.",
    "Posprocesamiento": "Verificar qué filas se guardaron antes del fallo posterior a la lectura.",
    "Carga parcial": "Comparar las filas recibidas con las procesadas.",
    "Archivo no encontrado": "Verificar el nombre esperado y la fecha del último envío.",
}


def diagnose(row, today):
    configured = [name for name in (row["remote"], "WebService" if row["web"] else None,
                                    "Portal" if row["portal"] else None) if name]
    dates = sorted({date.fromisoformat(d) for d in row["delivery_days"] or []})
    cadence = median((b-a).days for a, b in zip(dates, dates[1:])) if len(dates) >= 3 else None
    last = date.fromisoformat(row["last_sale"]) if row["last_sale"] else None
    gap = max(0, (today-last).days-1) if last else None
    receipt = datetime.fromisoformat(row["last_receipt"]) if row["last_receipt"] else None
    silence = (today-receipt.date()).days if receipt else None
    late = cadence is not None and silence is not None and silence > 2 * cadence
    issue_days = row["incident_days"] or 0
    issue = row["issue"]
    shared = row["affected"] or 0
    # A historical error is evidence, not a claim that the connection is still down.
    if issue_days >= 3:
        status = STATES[0]
        reason = f"Incidencias en {issue_days} de los últimos 7 días. {issue}."
        action = ACTIONS.get(issue, "Revisar los eventos en el Monitor de Cargas.")
    elif not configured and not row["last_event"]:
        status = STATES[1]
        reason = "Sin canal identificado en la configuración ni en la bitácora."
        action = "Confirmar la incorporación del local, su vigencia y el canal de entrega."
    elif gap is None or gap >= 7:
        status = STATES[2]
        reason = "Sin histórico de ventas." if gap is None else f"{gap} días completos sin ventas registradas."
        action = "Confirmar el inicio de operaciones y la primera carga." if gap is None else (
            "Comparar el período recibido con las fechas de venta almacenadas." if receipt else
            "Verificar el último envío en origen y la frecuencia acordada.")
    elif issue_days or late or not receipt or (row["no_file_count"] and silence >= 2):
        status = STATES[3]
        if issue_days:
            reason = f"{issue} en los últimos 7 días."
            action = ACTIONS.get(issue, "Contrastar el evento con las ventas guardadas.")
        else:
            reason = ("Sin recepción exitosa en la ventana observada." if not receipt else
                      f"{silence} días desde la última recepción.")
            action = "Comprobar el período y la frecuencia de los envíos."
    else:
        status = STATES[4]
        reason = "Ventas recientes y sin incidencias registradas en los últimos 7 días."
        action = "Mantener el seguimiento habitual."
    if status == STATES[2] and issue_days:
        reason += f" {issue} en los últimos 7 días."
        action = ACTIONS.get(issue, action)
    if late:
        reason += " El intervalo supera el doble de la mediana habitual."
    if shared > 1:
        reason += f" Fallos de conexión en {shared} locales con el mismo destino."
    return dict(id=row["id"], name=row["nombre"], status=status, reason=reason, action=action,
                channel=row["channel"] or " / ".join(configured) or "Sin identificar",
                configured=", ".join(configured), registered=row["registered"], last_sale=row["last_sale"],
                last_event=row["last_event"], last_receipt=row["last_receipt"], gap=gap, cadence=cadence,
                issue=issue, issue_channel=row["issue_channel"], last_issue=row["last_issue"],
                incidents=row["incidents"] or 0, incident_days=issue_days, shared=shared,
                no_file=row["no_file_count"] or 0, duplicates=row["duplicates_count"] or 0)


def snapshot(db, mall_id):
    data = db.rpc("integration_monitor", {"p_mall": mall_id}).execute().data
    today = datetime.fromisoformat(data["cutoff"]).date()
    rows = [diagnose(row, today) for row in data["rows"]]
    rows.sort(key=lambda r: (STATES.index(r["status"]), -r["incident_days"], r["name"].casefold(), r["id"]))
    return dict(mall=data["mall"], cutoff=data["cutoff"], zone=data["zone"], rows=rows)


def spreadsheet(data, selected):
    # Recheck the selected rows against authorized data. Do not export stale diagnoses or client text.
    current = {r["id"]: r for r in data["rows"]}
    if not selected or len(selected) > len(current):
        return None
    if any(not isinstance(r.get("id"), str) or current.get(r["id"]) != r for r in selected):
        return None
    if len({r["id"] for r in selected}) != len(selected):
        return None
    columns = [
        ("name", "Local", 30), ("channel", "Canal", 19), ("status", "Estado", 24),
        ("last_sale", "Última venta", 17), ("gap", "Días sin ventas", 18),
        ("last_event", "Último evento", 25), ("last_receipt", "Recepción en 60 días", 26),
        ("cadence", "Mediana (días)", 18), ("reason", "Diagnóstico", 55), ("action", "Qué revisar", 50),
        ("incidents", "Incidencias 7 d", 18), ("incident_days", "Días con incidencias", 23),
        ("issue", "Última incidencia", 26), ("issue_channel", "Canal del fallo", 18),
        ("last_issue", "Fecha del fallo", 25), ("shared", "Locales con fallo común", 26),
        ("no_file", "Sin archivo nuevo", 21), ("duplicates", "Eventos con duplicados", 26),
        ("configured", "Configuración", 28), ("registered", "Alta", 16),
    ]
    book = Workbook()
    sheet = book.active
    sheet.title = "Integraciones"
    sheet.freeze_panes = "B4"
    sheet.merge_cells("A1:I1")
    sheet["A1"] = f"Monitor de Integraciones · {data['mall']} · {data['cutoff'][:16].replace('T', ' ')} · {data['zone']}"
    sheet.merge_cells("A2:I2")
    sheet["A2"] = "Incidencias de 7 días incluido hoy. Mediana de 60 días completos. Los estados son orientativos."
    for col, (_, label, width) in enumerate(columns, 1):
        sheet.column_dimensions[get_column_letter(col)].width = width
        cell = sheet.cell(3, col, label)
        cell.fill = PatternFill("solid", fgColor="164E63")
        cell.font = Font(bold=True, color="FFFFFF")
    for i, item in enumerate(selected, 4):
        sheet.row_dimensions[i].height = 90
        for j, (key, _, _) in enumerate(columns, 1):
            val = current[item["id"]][key]
            if val and key in ("registered", "last_sale"):
                val = date.fromisoformat(val)
            elif val and key in ("last_issue", "last_event", "last_receipt"):
                val = datetime.fromisoformat(val)
            cell = sheet.cell(i, j, val)
            if isinstance(val, date):
                cell.number_format = "dd/mm/yyyy hh:mm" if isinstance(val, datetime) else "dd/mm/yyyy"
            if isinstance(val, str):
                cell.data_type = "s"
            cell.alignment = Alignment(wrap_text=True, vertical="center")
    sheet.auto_filter.ref = f"A3:{get_column_letter(len(columns))}{sheet.max_row}"
    stream = BytesIO()
    book.save(stream)
    return stream.getvalue()
