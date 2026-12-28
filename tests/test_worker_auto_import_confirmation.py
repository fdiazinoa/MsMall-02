import importlib
import io
import stat as stat_module
import sys
from types import SimpleNamespace

import pytest


def _load_worker(monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "")
    monkeypatch.setenv("SUPABASE_KEY", "")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "")
    if "worker_importacion" in sys.modules:
        del sys.modules["worker_importacion"]
    import worker_importacion  # type: ignore
    return importlib.reload(worker_importacion)


class _FakeFile:
    def __init__(self, payload: bytes):
        self.payload = payload

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False

    def read(self):
        return self.payload


class _FakeSFTP:
    def __init__(self, files):
        self.files = dict(files)
        self.renames = []

    def stat(self, path):
        return SimpleNamespace(st_mode=stat_module.S_IFDIR)

    def listdir_attr(self, path):
        return [
            SimpleNamespace(
                filename=name,
                st_mode=stat_module.S_IFREG,
                st_mtime=1,
                st_size=len(content),
            )
            for name, content in self.files.items()
        ]

    def open(self, path, _mode):
        filename = path.split("/")[-1]
        return _FakeFile(self.files[filename])

    def rename(self, old_path, new_path):
        old_name = old_path.split("/")[-1]
        new_name = new_path.split("/")[-1]
        self.renames.append((old_name, new_name))
        self.files[new_name] = self.files.pop(old_name)

    def close(self):
        return None


class _FakeSSH:
    def close(self):
        return None


class _FakeWorkerTable:
    def __init__(self, supabase, table_name):
        self.supabase = supabase
        self.table_name = table_name
        self.payload = None
        self._select = None
        self._filters = []
        self._in_filters = []
        self._write_mode = None
        self._upsert_options = {}

    def select(self, value, *_args, **_kwargs):
        self._select = value
        return self

    def eq(self, column, value):
        self._filters.append((column, value))
        return self

    def in_(self, column, values):
        self._in_filters.append((column, set(values or [])))
        return self

    def insert(self, payload):
        self.payload = payload
        self._write_mode = "insert"
        return self

    def upsert(self, payload, **kwargs):
        self.payload = payload
        self._write_mode = "upsert"
        self._upsert_options = dict(kwargs)
        self.supabase.upsert_calls.append({
            "table": self.table_name,
            "payload": payload,
            **kwargs,
        })
        return self

    def execute(self):
        if self.payload is not None:
            rows = self.payload if isinstance(self.payload, list) else [self.payload]
            table_rows = self.supabase.tables.setdefault(self.table_name, [])
            if self._write_mode != "upsert":
                table_rows.extend([dict(row) for row in rows])
                return SimpleNamespace(data=rows)

            inserted = []
            conflict_columns = [
                column.strip()
                for column in str(self._upsert_options.get("on_conflict") or "").split(",")
                if column.strip()
            ]
            for row in rows:
                conflict = next(
                    (
                        existing
                        for existing in table_rows
                        if conflict_columns
                        and all(existing.get(column) == row.get(column) for column in conflict_columns)
                    ),
                    None,
                )
                if conflict is not None and self._upsert_options.get("ignore_duplicates"):
                    continue
                if conflict is not None:
                    conflict.update(dict(row))
                    inserted.append(dict(conflict))
                    continue
                table_rows.append(dict(row))
                inserted.append(dict(row))
            return SimpleNamespace(data=inserted)

        rows = list(self.supabase.tables.get(self.table_name, []))
        for column, value in self._filters:
            rows = [row for row in rows if row.get(column) == value]
        for column, values in self._in_filters:
            rows = [row for row in rows if row.get(column) in values]
        if self._select and self._select != "*":
            columns = [col.strip() for col in str(self._select).split(",")]
            rows = [{col: row.get(col) for col in columns} for row in rows]
        return SimpleNamespace(data=rows)


class _FakeWorkerSupabase:
    def __init__(self):
        self.tables = {}
        self.upsert_calls = []

    def table(self, table_name):
        return _FakeWorkerTable(self, table_name)


class _FakeLogQuery:
    def __init__(self, rows):
        self.rows = rows

    def select(self, *_args, **_kwargs):
        return self

    def eq(self, *_args, **_kwargs):
        return self

    def order(self, *_args, **_kwargs):
        return self

    def limit(self, *_args, **_kwargs):
        return self

    def execute(self):
        return SimpleNamespace(data=self.rows)


class _FakeLogSupabase:
    def __init__(self, rows):
        self.rows = rows

    def table(self, table_name):
        assert table_name == "logs_carga"
        return _FakeLogQuery(self.rows)


def test_worker_normalizes_remote_host_with_protocol_and_path(monkeypatch):
    worker = _load_worker(monkeypatch)

    assert worker._normalize_remote_host("ftp://ftp.sambilftp.com/") == "ftp.sambilftp.com"
    assert worker._normalize_remote_host("sftp://www.example.com/inbox") == "www.example.com"
    assert worker._candidate_hosts("sftp://www.example.com/inbox") == ["www.example.com", "example.com"]


def test_worker_ftp_client_uses_normalized_host(monkeypatch):
    worker = _load_worker(monkeypatch)
    calls = []

    class FakeFTP:
        def connect(self, host, port, timeout=0):
            calls.append(("connect", host, port, timeout))

        def login(self, user, password):
            calls.append(("login", user, password))

        def set_pasv(self, enabled):
            calls.append(("set_pasv", enabled))

        def close(self):
            calls.append(("close",))

    monkeypatch.setattr(worker, "FTP", FakeFTP)

    worker.get_ftp_client("ftp://ftp.sambilftp.com/", 21, "demo", "secret")

    assert calls[0] == ("connect", "ftp.sambilftp.com", 21, 10)
    assert ("login", "demo", "secret") in calls
    assert ("set_pasv", True) in calls


def test_worker_process_file_logic_generates_invoice_sequence(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_db = _FakeWorkerSupabase()
    monkeypatch.setattr(worker, "supabase", fake_db)

    content = "\n".join([
        "fecha_venta,total_bruto,total_impuestos,total_neto",
        "2026-03-01,100,18,82",
        "2026-03-01,200,36,164",
    ])
    config = {
        "nombre": "PABT-01",
        "id": "local-1",
        "mall_id": "mall-1",
        "codigo_interno": "PABT-01",
        "file_type": "CSV",
        "mapping_config": {
            "fecha_venta": "fecha_venta",
            "total_bruto": "total_bruto",
            "total_impuestos": "total_impuestos",
            "total_neto": "total_neto",
        },
        "constants_config": {
            "_factura_numero_mode": "generated_sequence",
        },
    }

    count, errors, stats = worker.process_file_logic(config, "ventas.csv", content)

    assert count == 2
    assert errors == []
    assert stats["moving_window_mode"] is False
    assert [row["factura_no"] for row in fake_db.tables["ventas"]] == [
        "PABT01202603010001",
        "PABT01202603010002",
    ]


def test_worker_processes_single_no_header_row_like_manual_jumbo_import(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_db = _FakeWorkerSupabase()
    monkeypatch.setattr(worker, "supabase", fake_db)

    content = "VT280926|28/09/2026|10:00||||118|18|100"
    config = {
        "nombre": "JUMBO",
        "id": "local-jumbo",
        "mall_id": "mall-agora",
        "codigo_interno": "45",
        "file_type": "TXT",
        "mapping_config": {
            "fecha_venta": "col_2",
            "total_bruto": "col_7",
            "total_impuestos": "col_8",
            "total_neto": "col_9",
        },
        "constants_config": {
            "_has_header": "false",
            "_data_start_row": "1",
            "_date_format": "DD/MM/YYYY",
            "local_codigo": "45",
            "_factura_numero_mode": "concat",
            "_factura_numero_concat_fields": "col_1,col_2",
            "_factura_numero_concat_separator": "-",
        },
    }

    count, errors, stats = worker.process_file_logic(config, "VT280926.txt", content)

    assert count == 1
    assert errors == []
    assert stats["rows_read"] == 1
    assert stats["zero_data_reason"] is None
    assert fake_db.tables["ventas"][0] == {
        "local_id": "local-jumbo",
        "mall_id": "mall-agora",
        "fecha": "2026-09-28",
        "factura_no": "VT280926-28092026",
        "total_bruto": 118.0,
        "total_impuestos": 18.0,
        "total_neto": 100.0,
    }


def test_worker_no_header_data_start_row_skips_provider_preamble(monkeypatch):
    worker = _load_worker(monkeypatch)

    rows, line_start, has_header = worker._worker_delimited_rows(
        "REPORTE DE VENTAS\nA;28/09/2026;118;18;100",
        {"_has_header": "false", "_data_start_row": "2"},
    )

    assert has_header is False
    assert line_start == 2
    assert rows == [{
        "col_1": "A",
        "col_2": "28/09/2026",
        "col_3": "118",
        "col_4": "18",
        "col_5": "100",
    }]


def test_worker_process_file_logic_rejects_closed_import_period(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_db = _FakeWorkerSupabase()
    monkeypatch.setattr(worker, "supabase", fake_db)

    content = "\n".join([
        "fecha_venta,total_bruto,total_impuestos,total_neto",
        "2026-05-31,100,18,82",
        "2026-06-01,200,36,164",
    ])
    config = {
        "nombre": "PABT-01",
        "id": "local-1",
        "mall_id": "mall-1",
        "codigo_interno": "PABT-01",
        "fecha_corte_importacion": "2026-05-31",
        "file_type": "CSV",
        "mapping_config": {
            "fecha_venta": "fecha_venta",
            "total_bruto": "total_bruto",
            "total_impuestos": "total_impuestos",
            "total_neto": "total_neto",
        },
        "constants_config": {
            "_factura_numero_mode": "generated_sequence",
        },
    }

    count, errors, _stats = worker.process_file_logic(config, "ventas.csv", content)

    assert count == 1
    assert len(errors) == 1
    assert errors[0]["linea"] == 2
    assert "periodo cerrado" in errors[0]["error"]
    assert fake_db.tables["ventas"][0]["factura_no"] == "PABT01202606010002"
    assert fake_db.tables["ventas"][0]["fecha"] == "2026-06-01"


def test_worker_process_file_logic_parses_comma_decimal_mapping(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_db = _FakeWorkerSupabase()
    monkeypatch.setattr(worker, "supabase", fake_db)

    content = "\n".join([
        "NCF\tFECHA\tHORA\tTOTALBRUTO\tTOTALIMPUESTOS\tTOTALNETO",
        "E320000378096\t1/05/2026\t15:57\t3,385,593,220\t609,406,780\t3995,00",
    ])
    config = {
        "nombre": "L001",
        "id": "local-1",
        "mall_id": "mall-1",
        "codigo_interno": "L001",
        "file_type": "TXT",
        "mapping_config": {
            "factura_numero": "NCF",
            "fecha_venta": "FECHA",
            "total_bruto": "TOTALNETO",
            "total_impuestos": "TOTALIMPUESTOS",
            "total_neto": "TOTALBRUTO",
        },
        "constants_config": {
            "_decimal_separator": ",",
        },
    }

    count, errors, _stats = worker.process_file_logic(config, "ventas.txt", content)

    assert count == 1
    assert errors == []
    row = fake_db.tables["ventas"][0]
    assert row["factura_no"] == "E320000378096"
    assert row["fecha"] == "2026-05-01"
    assert row["total_bruto"] == 3995.0
    assert row["total_impuestos"] == 609.40678
    assert row["total_neto"] == 3385.59322


def test_worker_process_file_logic_accepts_iso_datetime_in_date_column(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_db = _FakeWorkerSupabase()
    monkeypatch.setattr(worker, "supabase", fake_db)

    content = "\n".join([
        "ID_TRANSACCION,FECHA,HORA,TOTALBRUTO,TOTALIMPUESTOS,TOTALNETO,NUMSERIE",
        "704401,2026-07-25 00:00:00,0,351.5600,98.4400,450.0000,10026",
    ])
    config = {
        "nombre": "DOMINOS PIZZA",
        "id": "local-1",
        "mall_id": "mall-1",
        "codigo_interno": "26",
        "file_type": "TXT",
        "mapping_config": {
            "factura_numero": "ID_TRANSACCION",
            "fecha_venta": "FECHA",
            "hora_transaccion": "HORA",
            "total_bruto": "TOTALBRUTO",
            "total_impuestos": "TOTALIMPUESTOS",
            "total_neto": "TOTALNETO",
        },
        "constants_config": {
            "_date_format": "YYYY-MM-DD",
            "local_codigo": "26",
        },
    }

    count, errors, stats = worker.process_file_logic(
        config,
        "output_25072026.txt",
        content,
    )

    assert count == 1
    assert errors == []
    assert stats["date_min"] == "2026-07-25"
    assert stats["date_max"] == "2026-07-25"
    row = fake_db.tables["ventas"][0]
    assert row["factura_no"] == "704401"
    assert row["fecha"] == "2026-07-25"
    assert row["total_bruto"] == 351.56
    assert row["total_impuestos"] == 98.44
    assert row["total_neto"] == 450.0


def test_worker_process_file_logic_removes_configured_special_characters(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_db = _FakeWorkerSupabase()
    monkeypatch.setattr(worker, "supabase", fake_db)

    content = "\n".join([
        "ID_TRANSACCION,FECHA,TOTALBRUTO,TOTALIMPUESTOS,TOTALNETO",
        '"INV#1001","2026-03-06","1#18.00","1#8.00","1#00.00"',
    ])
    config = {
        "nombre": "Prestige",
        "id": "local-1",
        "mall_id": "mall-1",
        "file_type": "CSV",
        "mapping_config": {
            "factura_numero": "ID_TRANSACCION",
            "fecha_venta": "FECHA",
            "total_bruto": "TOTALBRUTO",
            "total_impuestos": "TOTALIMPUESTOS",
            "total_neto": "TOTALNETO",
        },
        "constants_config": {
            "_remove_special_chars": "true",
            "_special_chars_to_remove": "#",
        },
    }

    count, errors, _stats = worker.process_file_logic(config, "prestige.csv", content)

    assert count == 1
    assert errors == []
    row = fake_db.tables["ventas"][0]
    assert row["factura_no"] == "INV1001"
    assert row["fecha"] == "2026-03-06"
    assert row["total_bruto"] == 118.0
    assert row["total_impuestos"] == 18.0
    assert row["total_neto"] == 100.0


def test_worker_process_file_logic_flattens_nested_json_mapping(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_db = _FakeWorkerSupabase()
    monkeypatch.setattr(worker, "supabase", fake_db)

    content = """
    {
      "sales": [
        {
          "invoiceDate": "2026-07-25",
          "invoiceNumber": "CK-1001",
          "totals": {
            "subtotal": 1000,
            "taxTotal": 180,
            "grandTotal": 1180
          },
          "fiscalData": {"ncf": "B0200000001"}
        }
      ]
    }
    """
    config = {
        "nombre": "Calvin Klein",
        "id": "local-1",
        "mall_id": "mall-1",
        "file_type": "JSON",
        "mapping_config": {
            "fecha_venta": "invoiceDate",
            "factura_numero": "invoiceNumber",
            "total_bruto": "totals.subtotal",
            "total_impuestos": "totals.taxTotal",
            "total_neto": "totals.grandTotal",
        },
        "constants_config": {},
    }

    count, errors, stats = worker.process_file_logic(config, "ventas_20260725.json", content)

    assert count == 1
    assert errors == []
    assert stats["processing_error_count"] == 0
    row = fake_db.tables["ventas"][0]
    assert row["factura_no"] == "CK-1001"
    assert row["fecha"] == "2026-07-25"
    assert row["total_bruto"] == 1000.0
    assert row["total_impuestos"] == 180.0
    assert row["total_neto"] == 1180.0


def test_worker_inserts_new_rows_and_documents_exact_duplicates(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_db = _FakeWorkerSupabase()
    fake_db.tables["ventas"] = [
        {
            "local_id": "local-1",
            "fecha": "2026-07-25",
            "factura_no": "1168160",
            "total_bruto": 500.0,
        }
    ]
    monkeypatch.setattr(worker, "supabase", fake_db)

    content = "\n".join([
        "factura,fecha,bruto,impuestos,neto",
        "1168160,2026-07-25,500,90,410",
        "1168161,2026-07-25,750,135,615",
    ])
    config = {
        "nombre": "Pollo Victorina",
        "id": "local-1",
        "mall_id": "mall-1",
        "file_type": "CSV",
        "mapping_config": {
            "factura_numero": "factura",
            "fecha_venta": "fecha",
            "total_bruto": "bruto",
            "total_impuestos": "impuestos",
            "total_neto": "neto",
        },
        "constants_config": {},
    }

    count, details, stats = worker.process_file_logic(config, "DailySales.csv", content)
    estado, mensaje, confirmed = worker._resolve_worker_processing_outcome(count, details, stats)

    assert count == 1
    assert stats["duplicate_skipped"] == 1
    assert stats["processing_error_count"] == 0
    assert details == [
        {
            "linea": 2,
            "tipo": "duplicado",
            "accion": "omitido",
            "origen": "base_datos",
            "local_id": "local-1",
            "fecha": "2026-07-25",
            "factura_no": "1168160",
            "error": "Registro duplicado omitido: factura 1168160, fecha 2026-07-25.",
        }
    ]
    assert estado == "parcial"
    assert confirmed is True
    assert "1 registros nuevos" in mensaje
    assert "1 registros duplicados omitidos y documentados" in mensaje
    inserted = [row for row in fake_db.tables["ventas"] if row["factura_no"] == "1168161"]
    assert len(inserted) == 1
    assert fake_db.upsert_calls[0]["on_conflict"] == "local_id,fecha,factura_no"
    assert fake_db.upsert_calls[0]["ignore_duplicates"] is True


def test_worker_atomically_ignores_duplicate_if_prefilter_misses_it(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_db = _FakeWorkerSupabase()
    fake_db.tables["ventas"] = [
        {
            "local_id": "local-1",
            "mall_id": "mall-1",
            "fecha": "2026-07-25",
            "factura_no": "1168160",
            "total_bruto": 500.0,
        }
    ]
    monkeypatch.setattr(worker, "supabase", fake_db)
    monkeypatch.setattr(
        worker,
        "_filter_existing_sale_rows",
        lambda rows, line_numbers, _local_id: (rows, line_numbers, []),
    )

    content = "\n".join([
        "factura,fecha,bruto,impuestos,neto",
        "1168160,2026-07-25,500,90,410",
        "1168161,2026-07-25,750,135,615",
    ])
    config = {
        "nombre": "Pollo Victorina",
        "id": "local-1",
        "mall_id": "mall-1",
        "file_type": "CSV",
        "mapping_config": {
            "factura_numero": "factura",
            "fecha_venta": "fecha",
            "total_bruto": "bruto",
            "total_impuestos": "impuestos",
            "total_neto": "neto",
        },
        "constants_config": {},
    }

    count, details, stats = worker.process_file_logic(config, "DailySales.csv", content)

    assert count == 1
    assert stats["duplicate_skipped"] == 1
    assert stats["processing_error_count"] == 0
    assert details[0]["tipo"] == "duplicado"
    assert details[0]["origen"] == "conflicto_base_datos"
    assert fake_db.upsert_calls[0]["ignore_duplicates"] is True
    assert len(fake_db.tables["ventas"]) == 2


def test_worker_accepts_zero_value_sale_when_all_totals_are_zero(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_db = _FakeWorkerSupabase()
    monkeypatch.setattr(worker, "supabase", fake_db)

    content = "\n".join([
        "factura,fecha,bruto,impuestos,neto",
        "VOID-100,2026-07-25,0,0,0",
    ])
    config = {
        "nombre": "Pollo Victorina",
        "id": "local-1",
        "mall_id": "mall-1",
        "file_type": "CSV",
        "mapping_config": {
            "factura_numero": "factura",
            "fecha_venta": "fecha",
            "total_bruto": "bruto",
            "total_impuestos": "impuestos",
            "total_neto": "neto",
        },
        "constants_config": {},
    }

    count, errors, stats = worker.process_file_logic(config, "DailySales.csv", content)

    assert count == 1
    assert errors == []
    assert stats["processing_error_count"] == 0
    assert fake_db.tables["ventas"][0]["total_bruto"] == 0.0


def test_worker_moving_window_skips_existing_documents(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_db = _FakeWorkerSupabase()
    fake_db.tables["ventas"] = [
        {
            "local_id": "local-1",
            "fecha": "2026-05-01",
            "factura_no": "632026050110",
            "total_bruto": 8170.0,
        }
    ]
    monkeypatch.setattr(worker, "supabase", fake_db)

    content = "\n".join([
        "ID_TRANSACCION,FECHA,TOTALBRUTO,TOTALIMPUESTOS,TOTALNETO",
        "632026050110,20260501,8170.0,1470.6,6699.4",
        "632026050210,20260502,19155.0,3447.9,15707.1",
    ])
    config = {
        "nombre": "ZH_PC",
        "id": "local-1",
        "mall_id": "mall-1",
        "file_type": "CSV",
        "mapping_config": {
            "factura_numero": "ID_TRANSACCION",
            "fecha_venta": "FECHA",
            "total_bruto": "TOTALBRUTO",
            "total_impuestos": "TOTALIMPUESTOS",
            "total_neto": "TOTALNETO",
        },
        "constants_config": {
            "_moving_window_mode": "true",
        },
    }

    count, errors, stats = worker.process_file_logic(config, "ZH_PC.txt", content)

    assert count == 1
    assert len(errors) == 1
    assert errors[0]["tipo"] == "duplicado"
    assert errors[0]["fecha"] == "2026-05-01"
    assert errors[0]["factura_no"] == "632026050110"
    assert stats["moving_window_mode"] is True
    assert stats["duplicate_skipped"] == 1
    assert stats["processing_error_count"] == 0
    assert stats["date_min"] == "2026-05-01"
    assert stats["date_max"] == "2026-05-02"
    inserted = [row for row in fake_db.tables["ventas"] if row["factura_no"] == "632026050210"]
    assert len(inserted) == 1
    assert inserted[0]["fecha"] == "2026-05-02"


def test_worker_moving_window_all_duplicates_is_success(monkeypatch):
    worker = _load_worker(monkeypatch)

    estado, mensaje, confirmed = worker._resolve_worker_processing_outcome(
        0,
        [],
        {
            "moving_window_mode": True,
            "duplicate_skipped": 2,
            "date_min": "2026-05-01",
            "date_max": "2026-05-02",
        },
    )

    assert estado == "exito"
    assert confirmed is True
    assert "Archivo de ventana móvil procesado" in mensaje
    assert "0 registros nuevos insertados" in mensaje
    assert "2 registros ya existentes omitidos" in mensaje


def test_worker_standard_file_all_duplicates_is_success(monkeypatch):
    worker = _load_worker(monkeypatch)
    details = [
        {
            "linea": 2,
            "tipo": "duplicado",
            "accion": "omitido",
            "fecha": "2026-07-25",
            "factura_no": "1168160",
        }
    ]

    estado, mensaje, confirmed = worker._resolve_worker_processing_outcome(
        0,
        details,
        {
            "moving_window_mode": False,
            "duplicate_skipped": 1,
            "processing_error_count": 0,
        },
    )

    assert estado == "exito"
    assert confirmed is True
    assert "sin registros nuevos" in mensaje
    assert "1 registros duplicados omitidos y documentados" in mensaje


def test_worker_marks_error_when_no_insert_is_confirmed(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_sftp = _FakeSFTP({"ventas_20260301.json": b'{"rows":[]}'})
    triggered = []

    monkeypatch.setattr(worker, "connect_with_retries", lambda connector, attempts=3, base_delay=2: connector())
    monkeypatch.setattr(worker, "get_sftp_client", lambda *args, **kwargs: (_FakeSSH(), fake_sftp))
    monkeypatch.setattr(worker, "process_file_logic", lambda config, filename, content: (0, []))
    monkeypatch.setattr(worker, "insert_load_log", lambda *args, **kwargs: None)
    monkeypatch.setattr(worker, "run_local_risk_analysis_if_possible", lambda *args, **kwargs: triggered.append(True))

    worker.process_local_files({
        "nombre": "Cafe Santo Domingo",
        "id": "local-1",
        "mall_id": "mall-1",
        "sftp_protocol": "SFTP",
        "sftp_host": "example.com",
        "sftp_port": 22,
        "sftp_user": "demo",
        "sftp_pass": "secret",
        "sftp_path": ".",
        "file_type": "JSON",
        "accion_post_procesado": "RENOMBRAR_BACKUP",
        "prefijo_backup": "MS02_",
    })

    assert fake_sftp.renames == [("ventas_20260301.json", "ERR_ventas_20260301.json")]
    assert triggered == []


def test_worker_marks_success_with_pr_prefix_after_confirmed_insert(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_sftp = _FakeSFTP({"ventas_20260301.json": b'{"rows":[{"ok":true}]}'})
    triggered = []

    monkeypatch.setattr(worker, "connect_with_retries", lambda connector, attempts=3, base_delay=2: connector())
    monkeypatch.setattr(worker, "get_sftp_client", lambda *args, **kwargs: (_FakeSSH(), fake_sftp))
    monkeypatch.setattr(worker, "process_file_logic", lambda config, filename, content: (12, []))
    monkeypatch.setattr(worker, "insert_load_log", lambda *args, **kwargs: None)
    monkeypatch.setattr(worker, "run_local_risk_analysis_if_possible", lambda *args, **kwargs: triggered.append(kwargs.get("trigger")))

    worker.process_local_files({
        "nombre": "Cafe Santo Domingo",
        "id": "local-1",
        "mall_id": "mall-1",
        "sftp_protocol": "SFTP",
        "sftp_host": "example.com",
        "sftp_port": 22,
        "sftp_user": "demo",
        "sftp_pass": "secret",
        "sftp_path": ".",
        "file_type": "JSON",
        "accion_post_procesado": "RENOMBRAR_BACKUP",
        "prefijo_backup": "MS02_",
    })

    assert fake_sftp.renames == [("ventas_20260301.json", "PR_ventas_20260301.json")]
    assert triggered == ["worker_auto_import"]


def test_worker_builds_no_new_file_message_from_last_import_log(monkeypatch):
    worker = _load_worker(monkeypatch)
    monkeypatch.setattr(worker, "supabase", _FakeLogSupabase([
        {
            "fecha_hora": "2026-05-31T13:15:00-04:00",
            "archivo": "ventas_20260531.csv",
            "estado": "exito",
            "records_processed": 259,
        }
    ]))

    message = worker._build_no_new_file_message({"id": "local-1"})

    assert message == "Archivo nuevo no encontrado, ultimo archivo importado fecha 31/05/2026"


def test_worker_logs_no_new_file_message_when_sftp_has_no_pending_files(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_sftp = _FakeSFTP({})
    logs = []

    monkeypatch.setattr(worker, "connect_with_retries", lambda connector, attempts=3, base_delay=2: connector())
    monkeypatch.setattr(worker, "get_sftp_client", lambda *args, **kwargs: (_FakeSSH(), fake_sftp))
    monkeypatch.setattr(worker, "_build_no_new_file_message", lambda config: "Archivo nuevo no encontrado, ultimo archivo importado fecha 31/05/2026")
    monkeypatch.setattr(worker, "insert_load_log", lambda *args, **kwargs: logs.append((args, kwargs)))

    worker.process_local_files({
        "nombre": "Cafe Santo Domingo",
        "id": "local-1",
        "mall_id": "mall-1",
        "sftp_protocol": "SFTP",
        "sftp_host": "example.com",
        "sftp_port": 22,
        "sftp_user": "demo",
        "sftp_pass": "secret",
        "sftp_path": ".",
        "file_type": "CSV",
    })

    assert logs[0][0][3] == "Archivo nuevo no encontrado, ultimo archivo importado fecha 31/05/2026"
    assert logs[0][1]["metadata"]["reason"] == "no_new_file"
    assert logs[0][1]["records_processed"] == 0


def test_worker_empty_file_outcome_uses_zero_data_message(monkeypatch):
    worker = _load_worker(monkeypatch)
    fake_sftp = _FakeSFTP({"ventas_20260301.csv": b"fecha_venta,total_bruto\n"})
    logs = []

    monkeypatch.setattr(worker, "connect_with_retries", lambda connector, attempts=3, base_delay=2: connector())
    monkeypatch.setattr(worker, "get_sftp_client", lambda *args, **kwargs: (_FakeSSH(), fake_sftp))
    monkeypatch.setattr(worker, "insert_load_log", lambda *args, **kwargs: logs.append((args, kwargs)))
    monkeypatch.setattr(worker, "run_local_risk_analysis_if_possible", lambda *args, **kwargs: None)

    worker.process_local_files({
        "nombre": "Cafe Santo Domingo",
        "id": "local-1",
        "mall_id": "mall-1",
        "sftp_protocol": "SFTP",
        "sftp_host": "example.com",
        "sftp_port": 22,
        "sftp_user": "demo",
        "sftp_pass": "secret",
        "sftp_path": ".",
        "file_type": "CSV",
        "mapping_config": {
            "fecha_venta": "fecha_venta",
            "total_bruto": "total_bruto",
        },
    })

    assert logs[0][0][3] == "Archivo con encabezados, pero sin filas de datos."
    assert logs[0][0][2] == "error"
    assert logs[0][0][5] == [{"linea": 0, "error": "El archivo contiene encabezados, pero no filas de datos."}]
    assert logs[0][1]["metadata"]["zero_data_reason"] == "headers_only"
    assert logs[0][1]["metadata"]["rows_read"] == 0
    assert fake_sftp.renames == [("ventas_20260301.csv", "ERR_ventas_20260301.csv")]


def test_worker_distinguishes_empty_file_from_headers_only(monkeypatch):
    worker = _load_worker(monkeypatch)

    count, errors, stats = worker.process_file_logic(
        {"nombre": "Cafe", "id": "local-1", "mall_id": "mall-1", "file_type": "CSV"},
        "ventas.csv",
        "",
    )

    assert count == 0
    assert errors == [{"linea": 0, "error": "El archivo esta vacio."}]
    assert stats["zero_data_reason"] == "empty_file"
    assert stats["file_size_bytes"] == 0


def test_worker_reports_when_all_rows_fail_initial_validation(monkeypatch):
    worker = _load_worker(monkeypatch)

    count, errors, stats = worker.process_file_logic(
        {
            "nombre": "Cafe",
            "id": "local-1",
            "mall_id": "mall-1",
            "file_type": "CSV",
            "mapping_config": {"fecha_venta": "fecha", "total_bruto": "total"},
        },
        "ventas.csv",
        "fecha,total\nfecha-invalida,100\n",
    )
    estado, mensaje, confirmed = worker._resolve_worker_processing_outcome(count, errors, stats)

    assert (estado, confirmed) == ("error", False)
    assert mensaje == "Se leyeron 1 filas y ninguna paso la validacion inicial."
    assert stats["zero_data_reason"] == "all_rows_rejected"
    assert stats["rows_read"] == 1
    assert stats["rows_rejected"] == 1


def test_worker_strips_legacy_custom_prefix_when_building_standard_marker(monkeypatch):
    worker = _load_worker(monkeypatch)

    assert worker._build_marked_filename(
        "MS02_ventas_20260301.json",
        worker.AUTO_SUCCESS_PREFIX,
        ("MS02_",),
    ) == "PR_ventas_20260301.json"


def test_worker_failed_download_remains_pending_and_next_run_succeeds(monkeypatch):
    worker = _load_worker(monkeypatch)

    for protocol in ("SFTP", "FTP"):
        remote = _FakeSFTP({"Ventas kryolan2026-07-16.txt": b"sales"})
        calls = []
        logs = []

        def download():
            calls.append("download")
            if len(calls) == 1:
                raise TimeoutError("temporary transfer failure")
            return b"sales"

        def open_file(*_args):
            return _FakeFile(download())

        def retrbinary(_command, write):
            write(download())

        monkeypatch.setattr(remote, "open", open_file)
        remote.cwd = lambda _path: None
        remote.nlst = lambda: list(remote.files)
        remote.retrbinary = retrbinary
        remote.quit = lambda: None
        monkeypatch.setattr(worker, "get_sftp_client", lambda *_args: (_FakeSSH(), remote))
        monkeypatch.setattr(worker, "get_ftp_client", lambda *_args: remote)
        monkeypatch.setattr(worker, "insert_load_log", lambda *args, **kwargs: logs.append(args))
        monkeypatch.setattr(worker, "run_local_risk_analysis_if_possible", lambda *_args, **_kwargs: None)
        monkeypatch.setattr(worker, "process_file_logic", lambda *_args: (1, [], {}))
        config = {
            "nombre": "KRYOLAN",
            "id": "local-1",
            "mall_id": "mall-1",
            "sftp_protocol": protocol,
            "sftp_host": "example.test",
            "sftp_path": ".",
            "file_type": "TXT",
            "accion_post_procesado": "RENOMBRAR_BACKUP",
        }

        worker.process_local_files(config)
        assert remote.renames == []
        assert "Ventas kryolan2026-07-16.txt" in remote.files
        assert logs[-1][2] == "error"

        worker.process_local_files(config)
        assert remote.renames == [
            ("Ventas kryolan2026-07-16.txt", "PR_Ventas kryolan2026-07-16.txt")
        ]
        assert logs[-1][2] == "exito"


def test_ftp_period_uses_api_calendar_and_validates_custom_dates(monkeypatch):
    from datetime import datetime
    import pytest

    worker = _load_worker(monkeypatch)
    monkeypatch.setattr(worker, "_now_local", lambda: datetime(2026, 3, 1, 0, 1))
    constants = {}
    config = {"sftp_protocol": "FTP", "constants_config": constants}
    assert worker.ftp_sale_period(config) is None
    for mode, expected in {
        "all": None,
        "today": ("2026-03-01", "2026-03-01"),
        "yesterday": ("2026-02-28", "2026-02-28"),
        "current_month": ("2026-03-01", "2026-03-01"),
        "last_30_days": ("2026-01-31", "2026-03-01"),
    }.items():
        constants["_ftp_date_mode"] = mode
        assert worker.ftp_sale_period(config) == expected
    constants["_ftp_date_mode"] = "custom"
    for start, end in [("", ""), ("2026-02-29", "2026-03-01"), ("2026-03-02", "2026-03-01")]:
        constants.update(_ftp_start_date=start, _ftp_end_date=end)
        with pytest.raises(ValueError, match="Rango"):
            worker.ftp_sale_period(config)
    for protocol in ("API", "WEBSERVICE", "LOCAL"):
        assert worker.ftp_sale_period({**config, "sftp_protocol": protocol}) is None


def test_ftp_period_retains_mixed_files_and_skips_unselected_sales(monkeypatch):
    worker = _load_worker(monkeypatch)
    content = (
        b"factura_numero,fecha_venta,total_bruto,total_impuestos,total_neto\n"
        b"a,2026-06-01,100,18,82\nb,2026-06-02,100,18,82\n"
        b"c,2026-06-03,100,18,82\nd,2026-06-04,100,18,82\n"
    )
    actions = []
    logs = []
    monkeypatch.setattr(worker, "insert_load_log", lambda *a, **kw: logs.append(kw))
    monkeypatch.setattr(worker, "run_local_risk_analysis_if_possible", lambda *a, **kw: None)
    for protocol in ("FTP", "SFTP"):
        db = _FakeWorkerSupabase()
        monkeypatch.setattr(worker, "supabase", db)
        ftp = SimpleNamespace(cwd=lambda path: None, nlst=lambda: ["sales.csv"],
                              retrbinary=lambda cmd, write: write(content), quit=lambda: None)
        sftp = _FakeSFTP({"sales.csv": content})
        monkeypatch.setattr(worker, "get_ftp_client", lambda *a: ftp)
        monkeypatch.setattr(worker, "get_sftp_client", lambda *a: (_FakeSSH(), sftp))
        monkeypatch.setattr(worker, "handle_post_process_ftp", lambda *a, **kw: actions.append(a))
        monkeypatch.setattr(worker, "handle_post_process_sftp", lambda *a, **kw: actions.append(a))
        constants = {"_ftp_date_mode": "custom", "_ftp_start_date": "2026-06-02", "_ftp_end_date": "2026-06-03"}
        config = {"sftp_protocol": protocol, "id": "id", "mall_id": "mall", "nombre": "test",
                  "constants_config": constants, "accion_post_procesado": "ELIMINAR"}
        worker.process_local_files(config)
        assert logs[-1]["metadata"]["outside_period"] == 2
        worker.process_local_files(config)
        assert [row["factura_no"] for row in db.tables["ventas"]] == ["b", "c"]
        constants.update(_ftp_start_date="2026-06-05", _ftp_end_date="2026-06-05")
        worker.process_local_files(config)
        assert logs[-1]["metadata"]["outside_period"] == 4
        assert logs[-1]["records_processed"] == 0
        assert not actions


def test_filtered_batches_advance_past_retained_files(monkeypatch):
    worker = _load_worker(monkeypatch)
    files = [str(i) for i in range(22)]
    config = {"mall_id": "mall", "id": "local"}
    period = ("2026-01-01", "2026-01-01")
    assert worker._ftp_batch(files, config, period, 20) == files[:20]
    assert worker._ftp_batch(files, config, period, 20)[:2] == files[20:]
    assert worker._ftp_batch(files, config, None, 20) == files[:20]


def test_retained_ftp_files_do_not_block_new_or_late_arrivals(monkeypatch):
    from unittest.mock import MagicMock, call

    worker = _load_worker(monkeypatch)
    names = [f"Ventas_202611{day}.csv" for day in range(15, 31)]
    names += [f"Ventas_202612{day}.csv" for day in range(15, 19)]
    new = "Ventas_20261219.csv"
    late = "Ventas_20261110.csv"
    remote = _FakeSFTP({name: b"sales" for name in names + [new, late, "PR_old.csv", "ERR_old.csv"]})
    remote.cwd = lambda _path: None
    remote.nlst = lambda: list(remote.files)
    remote.retrbinary = lambda command, write: write(remote.files[command[5:]])
    remote.quit = lambda: None
    monkeypatch.setattr(worker, "get_ftp_client", lambda *_: remote)
    monkeypatch.setattr(worker, "insert_load_log", lambda *a, **kw: None)
    monkeypatch.setattr(worker, "run_local_risk_analysis_if_possible", lambda *a, **kw: None)
    db = MagicMock()
    query = db.table.return_value
    for method in ("select", "eq", "order", "limit"):
        getattr(query, method).return_value = query
    history = [dict(archivo=name, records_processed=0, duplicates="12") for name in reversed(names)]
    query.execute.return_value.data = history
    monkeypatch.setattr(worker, "supabase", db)
    processed = []

    def process(config, name, content):
        processed.append(name)
        return (0, [], {"duplicate_skipped": 12}) if name in names else (1, [], {})

    monkeypatch.setattr(worker, "process_file_logic", process)
    config = dict(id="store", mall_id="mall", nombre="Test", sftp_protocol="FTP",
                  accion_post_procesado="NINGUNA", constants_config={"_remote_file_order": "newest"})
    worker.process_local_files(config)
    db.table.assert_not_called()
    assert processed[0] == new and late not in processed

    processed.clear()
    config["constants_config"]["_ftp_prioritize_unseen"] = True
    worker.process_local_files(config)
    assert processed == [new, late] + names[:18]
    query.eq.assert_has_calls([call("mall_id", "mall"), call("local_id", "store"),
                               call("canal", "FTP"), call("estado", "exito")])
    assert remote.renames == []

    # A restart must still allow the two previously deferred files to be rechecked.
    query.execute.return_value.data = [
        dict(archivo=name, records_processed=1) for name in reversed(processed)
    ] + history
    processed.clear()
    worker.process_local_files(config)
    assert processed[:2] == names[-2:]
    assert len(processed) == 20

    query.execute.side_effect = RuntimeError("offline")
    processed.clear()
    worker.process_local_files(config)
    assert processed == [new] + list(reversed(names))[:19]


def test_backup_failure_has_its_own_stage_after_successful_insert(monkeypatch):
    worker = _load_worker(monkeypatch)
    for protocol in ("FTP", "SFTP"):
        remote = _FakeSFTP({"Agora.csv": b"sales"})
        remote.cwd = lambda _path: None
        remote.nlst = lambda: list(remote.files)
        remote.retrbinary = lambda command, write: write(remote.files[command[5:]])
        remote.quit = lambda: None

        def conflict(*args):
            raise FileExistsError("destination exists")

        remote.rename = conflict
        logs = []
        monkeypatch.setattr(worker, "get_ftp_client", lambda *_: remote)
        monkeypatch.setattr(worker, "get_sftp_client", lambda *_: (_FakeSSH(), remote))
        monkeypatch.setattr(worker, "process_file_logic", lambda *_: (165, [], {}))
        monkeypatch.setattr(worker, "insert_load_log", lambda *a, **kw: logs.append((a, kw)))
        worker.process_local_files(dict(id="local", mall_id="mall", nombre="Test",
                                        sftp_protocol=protocol, accion_post_procesado="RENOMBRAR_BACKUP"))
        success, failure = logs
        assert success[0][2] == "exito" and success[1]["records_processed"] == 165
        assert "post_process_action" not in success[1]["metadata"]
        assert failure[0][2] == "error" and failure[0][4] == success[0][4]
        assert failure[1]["metadata"]["post_process_action"] == "RENOMBRAR_BACKUP"


def test_remote_pilot_prioritizes_unattempted_files_and_revisits_retained(monkeypatch):
    from unittest.mock import MagicMock, call

    worker = _load_worker(monkeypatch)
    db = MagicMock()
    query = db.table.return_value
    for method in ("select", "eq", "order", "limit"):
        getattr(query, method).return_value = query
    monkeypatch.setattr(worker, "supabase", db)
    monkeypatch.setenv("WORKER_REMOTE_PILOT_LOCAL_IDS", "another, pilot")
    for protocol in ("FTP", "SFTP"):
        config = {"id": "pilot", "mall_id": "mall", "sftp_protocol": protocol,
                  "accion_post_procesado": "RENOMBRAR_BACKUP"}
        names = [f"{i:03}.csv" for i in range(22)]
        files = names[:] if protocol == "FTP" else [SimpleNamespace(filename=n) for n in names]
        history = [{"archivo": n} for n in reversed(names[:20]) for _ in range(2)]
        query.execute.return_value.data = history
        first = worker._ftp_batch(files[:], config, None, 20)
        assert first == files[20:] + files[:18]
        query.eq.assert_has_calls([call("mall_id", "mall"), call("local_id", "pilot"),
                                   call("canal", protocol), call("metadata->>source", "worker_auto_import")])
        query.execute.return_value.data = [{"archivo": getattr(f, "filename", f)}
                                           for f in reversed(first)] + history
        assert worker._ftp_batch(files[:], config, None, 20)[:2] == files[18:20]
        db.reset_mock()
        assert worker._ftp_batch(files[:], dict(config, id="other"), None, 20) == files[:20]
        assert worker._ftp_batch(files[:3], config, None, 20) == files[:3]
        db.table.assert_not_called()
        query.execute.side_effect = RuntimeError("offline")
        assert worker._ftp_batch(files[:], config, None, 20) == files[:20]
        query.execute.side_effect = None


@pytest.mark.parametrize("protocol", ["FTP", "SFTP"])
def test_remote_pilot_keeps_missing_invoices_until_correction(monkeypatch, protocol):
    worker = _load_worker(monkeypatch)
    monkeypatch.setenv("WORKER_REMOTE_PILOT_LOCAL_IDS", "pilot")
    header = b"factura_numero,fecha_venta,total_bruto,total_impuestos,total_neto\n"
    valid = b"A,2026-12-21,0,0,0\n"
    missing = b" ,2026-12-21,100,18,82\n,2026-12-21,0,0,0\n"
    logs = []
    remote = _FakeSFTP({"sales.csv": header + missing})
    remote.cwd = lambda path: None
    remote.nlst = lambda: list(remote.files)
    remote.retrbinary = lambda cmd, write: write(remote.files[cmd[5:]])
    remote.quit = lambda: None
    db = _FakeWorkerSupabase()
    monkeypatch.setattr(worker, "supabase", db)
    monkeypatch.setattr(worker, "get_ftp_client", lambda *a: remote)
    monkeypatch.setattr(worker, "get_sftp_client", lambda *a: (_FakeSSH(), remote))
    monkeypatch.setattr(worker, "insert_load_log", lambda *a, **kw: logs.append((a, kw)))
    monkeypatch.setattr(worker, "run_local_risk_analysis_if_possible", lambda *a, **kw: None)
    config = {"id": "pilot", "mall_id": "mall", "nombre": "Test", "sftp_protocol": protocol,
              "accion_post_procesado": "RENOMBRAR_BACKUP"}
    worker.process_local_files(config)
    assert logs[-1][0][2] == "error" and not db.upsert_calls
    assert logs[-1][1]["metadata"]["pending_invoice"] == 2
    assert not remote.renames
    remote.files["sales.csv"] = header + valid + missing
    worker.process_local_files(config)
    assert logs[-1][0][2] == "parcial" and logs[-1][1]["records_processed"] == 1
    assert logs[-1][0][5][0]["tipo"] == "sin_factura"
    worker.process_local_files(config)
    assert logs[-1][1]["metadata"]["duplicate_skipped"] == 1
    assert not remote.renames and len(db.tables["ventas"]) == 1
    remote.files["sales.csv"] = header + valid + b"B,2026-12-21,100,18,82\nC,2026-12-21,0,0,0\n"
    worker.process_local_files(config)
    assert [row["factura_no"] for row in db.tables["ventas"]] == ["A", "B", "C"]
    assert len(remote.renames) == 1


def test_remote_pilot_rotates_beyond_bounded_history(monkeypatch):
    from unittest.mock import MagicMock

    worker = _load_worker(monkeypatch)
    monkeypatch.setenv("WORKER_REMOTE_PILOT_LOCAL_IDS", "pilot")
    config = {"id": "pilot", "mall_id": "mall", "sftp_protocol": "FTP"}
    db = MagicMock()
    query = db.table.return_value
    for method in ("select", "eq", "order", "limit"):
        getattr(query, method).return_value = query
    monkeypatch.setattr(worker, "supabase", db)
    files = [f"{i:04}.csv" for i in range(600)]
    history = []
    visited = set()
    for _ in range(30):
        query.execute.return_value.data = history[:500]
        batch = worker._ftp_batch(files[:], config, None, 20)
        visited.update(batch)
        history = [{"archivo": n} for n in reversed(batch)] + history
    assert visited == set(files)


def test_remote_pilot_reserves_capacity_for_late_and_recent_files(monkeypatch):
    from datetime import date
    from unittest.mock import MagicMock

    worker = _load_worker(monkeypatch)
    monkeypatch.setenv("WORKER_REMOTE_PILOT_LOCAL_IDS", "pilot")
    config = {"id": "pilot", "mall_id": "mall", "sftp_protocol": "FTP"}
    db = MagicMock()
    query = db.table.return_value
    for method in ("select", "eq", "order", "limit"):
        getattr(query, method).return_value = query
    monkeypatch.setattr(worker, "supabase", db)
    query.execute.return_value.data = [{"archivo": "repeat_28122026.txt"}]
    late = ["unknown.txt", "bad_31112026.txt"] + [f"late_{d:02}082026.txt" for d in range(1, 25)]
    fresh = [f"new_{d}122026.txt" for d in range(18, 28)]
    batch = worker._ftp_batch(["repeat_28122026.txt"] + late + fresh, config, None, 20)
    assert batch == fresh + late[:10]
    assert worker._remote_filename_date("Ventas Castaner 20122026.txt") == date(2026, 12, 20)
    assert worker._remote_filename_date("2026-12-27.csv") == date(2026, 12, 27)
    assert worker._remote_filename_date("ventas_CC0041_20261226.csv") == date(2026, 12, 26)
    assert worker._remote_filename_date("bad_31112026.txt") == date.min


@pytest.mark.parametrize("protocol", ["FTP", "SFTP"])
def test_pilot_backup_keeps_existing_files_and_never_relabels_confirmed_sales(monkeypatch, protocol):
    worker = _load_worker(monkeypatch)
    monkeypatch.setenv("WORKER_REMOTE_PILOT_LOCAL_IDS", "pilot")
    db = _FakeWorkerSupabase()
    monkeypatch.setattr(worker, "supabase", db)
    logs = []
    monkeypatch.setattr(worker, "insert_load_log", lambda *a, **kw: logs.append((a, kw)))
    monkeypatch.setattr(worker, "run_local_risk_analysis_if_possible", lambda *a, **kw: None)
    config = {"id": "pilot", "mall_id": "mall", "nombre": "Test", "sftp_protocol": protocol,
              "accion_post_procesado": "RENOMBRAR_BACKUP"}
    payload = b"factura_numero,fecha_venta,total_bruto,total_impuestos,total_neto\nA,2026-12-21,100,18,82\n"
    prior = {"PR_sales.csv": b"old", "ERR_sales.csv": b"rejected"}
    remote = _FakeSFTP({**prior, "sales.csv": payload})
    remote.cwd = lambda path: None
    remote.nlst = lambda: list(remote.files)
    remote.retrbinary = lambda cmd, write: write(remote.files[cmd[5:]])
    remote.quit = lambda: None
    monkeypatch.setattr(worker, "get_ftp_client", lambda *a: remote)
    monkeypatch.setattr(worker, "get_sftp_client", lambda *a: (_FakeSSH(), remote))
    rename = remote.rename
    attempts = []

    def denied(source, target):
        attempts.append(target)
        raise PermissionError("Failure")

    remote.rename = denied
    worker.process_local_files(config)
    assert len(attempts) == 1 and "PR_sales_" in attempts[0]
    assert remote.files == {**prior, "sales.csv": payload}
    assert logs[-1][1]["metadata"]["post_process_action"] == "RENOMBRAR_BACKUP"
    assert logs[-1][1]["error_count"] == 1 and logs[-1][1]["records_processed"] == 0
    assert logs[-1][0][4] == logs[-2][0][4]
    assert "duplicate_skipped" not in logs[-1][1]["metadata"]
    remote.rename = rename
    worker.process_local_files(config)
    assert logs[-1][1]["metadata"]["duplicate_skipped"] == 1
    assert logs[-1][1]["records_processed"] == 0
    assert "sales.csv" not in remote.files
    assert len(db.tables["ventas"]) == 1
    assert remote.files[remote.renames[0][1]] == payload
    remote.files["sales.csv"] = b""
    worker.process_local_files(config)
    assert remote.renames[-1][1].startswith("ERR_sales_")
    assert all(remote.files[key] == value for key, value in prior.items())
    assert len(remote.files) == 4
    worker.process_local_files(config)
    assert len(remote.renames) == 2 and len(db.tables["ventas"]) == 1


def test_pilot_backup_checks_collision_and_fails_closed(monkeypatch):
    worker = _load_worker(monkeypatch)
    remote = _FakeSFTP({"sales.csv": b"new", "PR_sales_SAME.csv": b"old"})
    remote.nlst = lambda: list(remote.files)
    monkeypatch.setattr(worker.uuid, "uuid4", lambda: SimpleNamespace(hex="same"))
    with pytest.raises(FileExistsError):
        worker._pilot_backup(remote, "sales.csv", "PR_", "")
    with pytest.raises(FileNotFoundError):
        worker._pilot_backup(remote, "gone.csv", "PR_", "", path=".")
    remote.nlst = lambda: (_ for _ in ()).throw(TimeoutError())
    with pytest.raises(TimeoutError):
        worker._pilot_backup(remote, "sales.csv", "PR_", "")
    assert not remote.renames
