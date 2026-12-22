"""Separate a verified business date from activity on the local calendar."""
import logging
import re
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from services import sales_trace

# Only these mall/store/channel combinations have validated filename contracts.
AGORA = "e6e42c16-c789-46e9-be86-37a22af05d93"
FILE_RULES = {
    "f2e5b198-fee0-4829-8f71-a88c051b309e": ("FTP", r"agora_([0-9]{8}) (?:[01][0-9]|2[0-3])[0-5][0-9]\.txt", "%Y%m%d"),
    "479d55eb-df8f-4dc5-b85c-1704e68ae877": ("FTP", r"VENTASSPORTLINE([0-9]{8})\.csv", "%d%m%Y"),
    "5b01b376-ada8-44d3-bd26-dbe1d6a784a2": ("FTP", r"VENTASKIDS([0-9]{8})\.csv", "%d%m%Y"),
    "8d0fc5bf-f733-4ad5-b255-e96332b34812": ("SFTP", r"VENTASKICK([0-9]{8})\.csv", "%d%m%Y"),
}


def filename_day(mall, event):
    rule = FILE_RULES.get(str(event["local_id"]))
    if (mall != AGORA or not rule or event.get("canal") != rule[0]
            or event.get("source") != "worker_auto_import" or event.get("probe")
            or event.get("records_processed") != 0 or event.get("outside_period")
            or event.get("zero_data_reason") not in ("empty_file", "headers_only", "all_rows_rejected")
            or event.get("received_dates") or event.get("date_min") or event.get("date_max")
            or event.get("requested_start_date") or event.get("requested_end_date")):
        return None
    match = re.fullmatch(rule[1], event.get("archivo") or "")
    if not match:
        return None
    try:
        return datetime.strptime(match[1], rule[2]).date().isoformat()
    except ValueError:
        return None


def history_filters(mall, ids, start, end):
    # Include late imports even when the execution falls outside the displayed month.
    stores = sorted(ids.intersection(FILE_RULES))
    if mall != AGORA or not stores:
        return ""
    years = range(int(start[:4]), int(end[:4]) + 1)
    patterns = ",".join(f"archivo.like.*{y}.csv,archivo.like.agora_{y}*.txt" for y in years)
    return (f",and(local_id.in.({','.join(stores)}),or({patterns}),"
            "metadata->>zero_data_reason.in.(empty_file,headers_only,all_rows_rejected))")


def execution_window(db, mall, start, end):
    try:
        zone = ZoneInfo(db.table("malls").select("timezone").eq("id", mall).execute().data[0]["timezone"])
        first = datetime.combine(date.fromisoformat(start), time.min, zone)
        stop = datetime.combine(date.fromisoformat(end) + timedelta(days=1), time.min, zone)
        return zone, (
            f',and(fecha_hora.gte."{first.isoformat()}",fecha_hora.lt."{stop.isoformat()}",'
            'or(metadata->>reason.eq.no_new_file,estado.eq.error))'
        )
    except Exception:
        logging.getLogger(__name__).warning("Zona horaria del cubo no disponible para mall %s", mall)
        return None, ""


def activity(events, zone, start, end):
    """Describe only what the log proves. Never forward server messages to the UI."""
    notes = {}
    if not zone:
        return notes
    for event in events:
        try:
            when = datetime.fromisoformat(event["fecha_hora"].replace("Z", "+00:00"))
            if not when.tzinfo:
                continue
            local_time = when.astimezone(zone)
        except (ValueError, TypeError, AttributeError, KeyError):
            continue
        day = local_time.date().isoformat()
        key = str(event["local_id"]), day
        if not start <= day <= end or key in notes:
            continue
        channel = event.get("canal")
        if channel not in ("FTP", "SFTP", "WebService", "API", "Manual"):
            channel = "Integración"
        first = sales_trace.iso(event.get("date_min"))
        last = sales_trace.iso(event.get("date_max"))
        if event.get("reason") == "no_new_file":
            message = "No se encontró un archivo nuevo."
        elif event.get("connection_error"):
            message = "Falló una conexión sin fecha comercial confirmada."
        elif event.get("post_process_action") or backup_conflict(event):
            if backup_conflict(event):
                message = "Conflicto FTP 550. Ya existía el archivo de destino."
            elif event.get("post_process_action") in ("RENOMBRAR_BACKUP", "RENOMBRAR_PROCESADO"):
                message = "Falló el renombrado después de procesar el archivo."
            else:
                message = "Falló una operación posterior al procesamiento."
        elif event.get("zero_data_reason") in ("empty_file", "headers_only"):
            message = "Se encontró un archivo vacío o solo con encabezados."
        elif event.get("estado") == "error":
            message = "Se registró un error de integración."
        elif first and first == last and first != day:
            message = f"Se procesó un archivo correspondiente al {date.fromisoformat(first):%d/%m/%Y}."
        elif event.get("records_processed"):
            message = "Se procesaron registros sin confirmar ventas para este día."
        else:
            continue
        notes[key] = f"Actividad del local el {local_time:%d/%m/%Y a las %H:%M} ({channel}). {message}"
    return notes


def backup_conflict(event):
    return (event.get("canal") == "FTP" and event.get("source") == "worker_auto_import"
            and str(event.get("exception") or "").strip().startswith(
                "550 Cannot create a file when that file already exists"))


def history_note(info, day):
    """Facts only. Execution dates and sales dates are independent."""
    def fmt(value):
        return date.fromisoformat(value).strftime("%d/%m/%Y")

    parts = []
    registered = info.get("registered")
    previous = info.get("previous_sale")
    first = info.get("first_sale")
    activity = info.get("activity", {}).get(day)
    if activity and activity["updated"] and not activity["inserted"]:
        parts.append(f"MsExportador registró {activity['updated']} actualizaciones ese día, sin ventas nuevas.")
    elif activity and not activity["received"]:
        parts.append("MsExportador comunicó cero registros ese día, sin confirmar la fecha comercial.")
    if registered and day < registered:
        parts.append(f"Fecha anterior al alta en MsMall del {fmt(registered)}.")
    if previous:
        parts.append(f"Última venta antes del período el {fmt(previous)}.")
    elif first and day < first:
        parts.append(f"Primera venta registrada el {fmt(first)}.")
    elif not first:
        parts.append("Sin historial de ventas hasta el cierre del período.")
    lo, hi = info.get("range_start"), info.get("range_end")
    if lo and hi and (day < lo or day > hi):
        span = f"el {fmt(lo)}" if lo == hi else f"del {fmt(lo)} al {fmt(hi)}"
        parts.append(f"MsExportador reportó ventas {span} dentro del período consultado.")
    channel = info.get("channel")
    remote = info.get("remote")
    if info.get("receipt") and not activity:
        via = f" por {channel}" if channel in ("MsExportador", "WebService", "FTP", "SFTP", "API") else ""
        parts.append(f"Última recepción exitosa{via} el {fmt(info['receipt'])}.")
    elif not info.get("receipt"):
        channels = [remote if remote in ("FTP", "SFTP") else None,
                    "WebService" if info.get("web") else None, "portal" if info.get("portal") else None]
        configured = ", ".join(filter(None, channels))
        if configured:
            parts.append(f"Integración configurada ({configured}).")
        elif not remote:
            parts.append("Sin configuración FTP/SFTP, WebService habilitado ni acceso de portal identificado.")
    return " ".join(parts)


def fill_history(db, mall, pending, start, end):
    """One tenant-scoped lookup, only for blanks without a more specific note."""
    if not pending:
        return
    try:
        data = db.rpc("sales_cube_history", {
            "p_mall": mall, "p_locals": sorted({key[0] for key in pending}),
            "p_start": start, "p_end": end,
        }).execute().data
        if not isinstance(data, dict):
            return
        for (local, day), detail in pending.items():
            if data.get(local):
                detail["context"] = history_note(data[local], day)
    except Exception:
        logging.getLogger(__name__).warning("Historial adicional del cubo no disponible para mall %s", mall)
