"""Read-only daily diagnostics. Keep evidence out of the financial pivot."""
import logging
import os
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from services import cube_evidence, sales_reconciliation, sales_trace

import pandas as pd

LEGEND = {
    "ASD": "Archivo vacío o solo con encabezados",
    "SC": "Fallo de conexión documentado",
    "SD": "Sin datos de ventas",
    "EC": "Error de procesamiento",
    "DUP": "Duplicados rechazados sin ventas registradas",
    "SH": "Histórico insuficiente para determinar la causa",
}


TRACE_LEGEND = {
    "SA": "Ausencia de envío confirmada tras el vencimiento",
    "PE": "Dentro del plazo de entrega",
    "FE": "Fecha omitida en la respuesta completa",
    "FD": "Ventas recibidas de otra fecha",
}


DISPLAY_CODES = ("ASD", "SC", "SD", "EC", "FE", "FD")


def store_columns(diagnose):
    if not diagnose:
        return "id, nombre"
    return "id,nombre,activo" + (",calendar:constants_config->_delivery_calendar" if sales_trace.enabled() else "")


def enabled(grouping):
    return grouping.upper() == "DIA" and os.getenv("SALES_CUBE_DIAGNOSTICS", "").lower() in ("1", "true")


def classify(event):
    """A timestamp or an arbitrary filename alone never establishes a sales day."""
    start = event.get("requested_start_date")
    if not start or start != event.get("requested_end_date"):
        start = None
    single = event.get("date_min")
    if not single or single != event.get("date_max"):
        single = None
    day = start or single
    if not day or event.get("probe") or event.get("reason") == "no_new_file":
        return None
    if start and single and start != single:
        return start, "SH"
    code = "SH"
    if event.get("records_processed", 0) == 0:
        reason = event.get("zero_data_reason")
        if (start and event.get("source") == "client_portal" and event.get("estado") == "error"
                and event.get("error_count") and event.get("received_dates") == [start]):
            code = "EC"
        elif start and event.get("connection_error"):
            code = "SC"
        elif start and reason in ("empty_file", "headers_only"):
            code = "ASD"
        elif reason == "all_rows_rejected" or (start and event.get("processing_error_count")):
            code = "EC"
        elif start and not event.get("error_count") and (
            event.get("reason") == "empty_response" or event.get("records_received") == 0
        ):
            code = "SD"
        elif single == day and event.get("duplicate_skipped") and not event.get("error_count"):
            code = "DUP"
    return day, code


def _event_pages(db, mall, ids, projection, filters):
    # Bound scans on (mall_id, fecha_hora) even on the last, sparse page.
    # Cover the full execution history: uploads may arrive outside the sales period.
    def edge(desc):
        rows = (db.table("logs_carga").select("fecha_hora").eq("mall_id", mall)
                .order("fecha_hora", desc=desc, nullsfirst=False).limit(1).execute().data)
        return datetime.fromisoformat(rows[0]["fecha_hora"].replace("Z", "+00:00")) if rows else None

    first = edge(False)
    if first is None:
        return
    stop = edge(True) + timedelta(microseconds=1)
    while stop > first:
        lower = stop - timedelta(days=14)
        cursor = None
        while True:
            query = (db.table("logs_carga").select("id," + projection).eq("mall_id", mall)
                     .gte("fecha_hora", lower.isoformat()).lt("fecha_hora", stop.isoformat()))
            if len(ids) <= 60:
                query = query.in_("local_id", sorted(ids))
            condition = filters
            if cursor:
                stamp, uid = cursor
                condition = (f'and(or({filters}),or(fecha_hora.lt."{stamp}",'
                             f'and(fecha_hora.eq."{stamp}",id.lt.{uid})))')
                query = query.lte("fecha_hora", stamp)
            rows = (query.or_(condition).order("fecha_hora", desc=True).order("id", desc=True)
                    .limit(500).execute().data or [])
            yield rows
            if len(rows) < 500:
                break
            cursor = rows[-1]["fecha_hora"], rows[-1]["id"]
        stop = lower


def load_events(db, mall, ids, start, end, context=None):
    fields = ("exception", "post_process_action", "requested_start_date", "requested_end_date", "date_min", "date_max",
              "probe", "reason", "zero_data_reason", "connection_error", "records_received",
              "processing_error_count", "duplicate_skipped")
    trace = sales_trace.enabled()
    if trace:
        fields += ("source", "insertion_error_dates", "received_dates", "response_complete", "failed_dates", "outside_period",
                   "rows_rejected", "part_valid", "chunk_total", "chunk_index", "batch_row_count")
    projection = "local_id,archivo,canal,fecha_hora,records_processed,error_count,batch_id,estado," + ",".join(
        f"{field}:metadata->{field}" for field in fields
    )
    latest = {}
    try:
        # Filter by commercial date, not execution time, to include late retries.
        start, end = date.fromisoformat(start).isoformat(), date.fromisoformat(end).isoformat()
        filters = ",".join(
            f"and(metadata->>{field}.gte.{start},metadata->>{field}.lte.{end})"
            for field in ("requested_start_date", "date_min")
        )
        if trace:
            filters += f",and(metadata->>source.eq.client_portal,metadata->>date_min.lte.{end},metadata->>date_max.gte.{start})"
            filters += f",and(metadata->>requested_start_date.lte.{end},metadata->>requested_end_date.gte.{start})"
        zone = None
        if trace and context is not None:
            zone, window = cube_evidence.execution_window(db, mall, start, end)
            filters += window + cube_evidence.history_filters(mall, ids, start, end)
        events = []
        for rows in _event_pages(db, mall, ids, projection, filters):
            events.extend(e for e in rows if str(e["local_id"]) in ids and not e.get("probe"))
        if context is not None:
            context.update(cube_evidence.activity(events, zone, start, end))
        for event in sales_trace.joined_batches(events) if trace else events:
            if (event.get("reason") == "no_new_file" or event.get("post_process_action")
                    or cube_evidence.backup_conflict(event)):
                continue
            named = cube_evidence.filename_day(mall, event) if trace else None
            if named:
                event = dict(event, requested_start_date=named, requested_end_date=named)
            result = classify(event)
            statuses = dict(sales_trace.missing_days(event, start, end)) if trace else {}
            if result and start <= result[0] <= end:
                day, code = result
                if code != "SH" and not (code == "SD" and event.get("response_complete") is False):
                    statuses[day] = code
                else:
                    statuses.setdefault(day, "SH")
            if (trace and event.get("source") == "client_portal" and event.get("estado") in ("error", "parcial")
                    and event.get("error_count")):
                for day in event.get("insertion_error_dates") or []:
                    if start <= day <= end:
                        statuses[day] = "EC"
            for day, code in statuses.items():
                detail = {"code": code, "channel": event.get("canal"), "at": event["fecha_hora"]}
                if code == "SD":
                    detail["note"] = "Se recibió una respuesta sin registros."
                if named and code in ("ASD", "EC"):
                    detail["note"] = f"Fecha identificada por el archivo {event['archivo']}."
                latest.setdefault((str(event["local_id"]), day), detail)
        return latest
    except Exception:
        logging.getLogger(__name__).warning("Evidencia del cubo no disponible para mall %s", mall)
        return None


def zero_notes(db, mall, keys, metric):
    """Check actual transactions even when the cube used a daily aggregate."""
    notes = {}
    if metric not in ("total_neto", "total_bruto"):
        return notes
    try:
        pairs = list(keys)
        for index in range(0, len(pairs), 40):
            batch = pairs[index:index + 40]
            filters = ",".join(f"and(local_id.eq.{local},fecha.eq.{day})" for local, day in batch)
            evidence = {key: [] for key in batch}
            offset = 0
            while True:
                rows = (db.table("ventas").select(f"local_id,fecha,{metric},source:metadata->>source")
                        .eq("mall_id", mall).or_(filters).order("id")
                        .range(offset, offset + 499).execute().data or [])
                for row in rows:
                    evidence[row["local_id"], row["fecha"]].append(row)
                if len(rows) < 500:
                    break
                offset += len(rows)
            for key, records in evidence.items():
                if not records or len(records) != keys[key]:
                    continue
                amounts = [r[metric] for r in records]
                if None in amounts or round(sum(amounts), 2) != 0:
                    continue
                if min(amounts) < 0 < max(amounts):
                    notes[key] = "Movimientos positivos y negativos compensados"
                elif all(v == 0 for v in amounts) and all(
                    r.get("source") == "exporter_webservice" for r in records
                ):
                    notes[key] = "Importe cero declarado en MsExportador"
    except Exception:
        logging.getLogger(__name__).warning("No se pudo verificar el saldo cero para mall %s", mall)
    return notes


def daily_cube(db, service, mall, stores, ids, sales, snapshot, dimension, metric, start, end):
    dates = pd.date_range(start, end)
    labels = dates.strftime("%d/%m").tolist()
    if len(set(labels)) != len(labels):
        labels = dates.strftime("%d/%m/%Y").tolist()
    days = dict(zip(dates.strftime("%Y-%m-%d"), labels))
    allowed = set(ids)
    names = {str(s["id"]): s["nombre"] for s in stores if str(s["id"]) in allowed}
    counts = Counter(names.values())
    active = {str(s["id"]) for s in stores if s.get("activo") is not False}
    present = Counter()
    for sale in sales:
        key = str(sale["local_id"]), str(sale["fecha"])[:10]
        if sale.get("transacciones", 1) or sale.get("total_neto") or sale.get("total_bruto"):
            present[key] += sale.get("transacciones", 1)
    included = (active & allowed) | {local for local, _ in present}
    if not included or not days:
        return {"columns": ["local_nombre", *labels, "TOTAL_FILA"], "data": [], "grand_totals": {}}

    # Use unique pivot labels for homonyms. Placeholders have zero weight even for counts.
    display = {i: names[i] if counts[names[i]] == 1 else f"{names[i]} ({i})" for i in included}
    frame = pd.DataFrame([dict(r, transacciones=r.get("transacciones", 1)) for r in sales
                          if str(r["local_id"]) in included] + [
        dict(local_id=i, fecha=start, total_neto=0, total_bruto=0, transacciones=0)
        for i in included - {local for local, _ in present}
    ])
    frame["local_id"] = frame["local_id"].astype(str)
    frame["local_nombre"] = frame["local_id"].map(display)
    if len(labels[0]) > 5:
        frame.attrs["day_format"] = "%d/%m/%Y"
    cube = service.build_cube_response(frame, "DIA", metric, start, end, snapshot, dimension)
    covered = Counter(local for local, _ in present)
    missing = {i for i in included if covered[i] < len(days)}
    context = {}
    events = load_events(db, mall, missing, start, end, context) if missing else {}
    by_name = {name: i for i, name in display.items()}
    trace = sales_trace.enabled()
    cube["legend"] = {**LEGEND, **TRACE_LEGEND} if trace else LEGEND
    alerts = {}
    if sales_reconciliation.enabled():
        result = sales_reconciliation.inspect_days(db, mall, included, start, end, sales)
        if result is None:
            cube["reconciliation"] = "Conciliación no disponible. Importes sin verificar."
        else:
            alerts, comparable = result
            cube["legend"] = {**cube["legend"], "DIF": "Diferencia financiera o de registros"}
            cube["reconciliation"] = (
                "Se compararon las ventas guardadas con el cubo. "
                f"MsExportador permitió comparar lo recibido con lo guardado en {comparable} "
                "combinaciones de local y día. El emisor no declara importes diarios."
            )
    now = datetime.now(timezone.utc)
    calendars = {str(s["id"]): sales_trace.calendar_entries(s.get("calendar")) for s in stores}
    pending = {}
    zeros = {}
    for row in cube["data"]:
        if row.get("row_type") == "group":
            continue
        local = by_name[row["row_label"][2:] if dimension else row["local_nombre"]]
        row["local_id"] = local
        diagnostics = row["diagnostics"] = {}
        last_sale = None
        for day, label in days.items():
            key = local, day
            if key not in present:
                detail = (events or {}).get(key)
                if key in alerts:
                    if detail and detail.get("code") in DISPLAY_CODES:
                        detail = dict(detail, warning="DIF", difference=alerts[key])
                    else:
                        detail = {"code": "DIF", "note": alerts[key]}
                if trace and events is not None and not detail:
                    detail = sales_trace.deadline_status(calendars.get(local, {}).get(day), now)
                detail = detail or {"code": "SH"}
                if detail["code"] not in DISPLAY_CODES:
                    if events is None:
                        note = "No se pudo consultar el historial de integración."
                    else:
                        note = context.get(key, "")
                        if not note and last_sale:
                            note = f"La última venta anterior en el período consultado fue el {last_sale}."
                    detail = dict(detail, context=note)
                    if trace and not note:
                        pending[key] = detail
                diagnostics[label] = detail
            elif row[label] == 0:
                zeros[key] = diagnostics[label] = {
                    "note": "Saldo registrado en cero. Declaración de origen sin verificar."
                }
            if key in present:
                last_sale = label
            if key in alerts and key in present:
                detail = diagnostics.setdefault(label, {})
                detail.update(warning="DIF", difference=alerts[key])
    cube_evidence.fill_history(db, mall, pending, start, end)
    for key, note in zero_notes(db, mall, {k: present[k] for k in zeros}, metric).items():
        zeros[key]["note"] = note
    return cube


def display_cube(cube):
    """Project the internal daily diagnostics onto the shared web and Excel view."""
    if "legend" not in cube:
        return cube
    legend = {code: cube["legend"][code] for code in DISPLAY_CODES if code in cube["legend"]}
    rows = []
    for original in cube["data"]:
        row = original.copy()
        rows.append(row)
        if "diagnostics" not in row:
            continue
        visible = row["diagnostics"] = {}
        for label, detail in original["diagnostics"].items():
            code = detail.get("code")
            if code in legend:
                visible[label] = {field: detail[field] for field in ("code", "channel", "at", "note") if field in detail}
            elif code:
                # Missing dates use a zero placeholder in the pivot. Real zeros have no code.
                row[label] = None
                context = detail.get("context")
                visible[label] = {
                    "code": "SD",
                    "note": (context + " Sin causa confirmada para esta fecha." if context else
                             "No hay evidencia suficiente para confirmar la causa de este día."),
                }
            elif detail.get("note"):
                visible[label] = {"note": detail["note"]}
    result = dict(cube, data=rows, legend=legend)
    result.pop("reconciliation", None)
    return result
