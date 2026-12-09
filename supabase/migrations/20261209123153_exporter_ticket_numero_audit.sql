-- Restore the visible number from the original WebService row without changing the sales key.
update public.ventas as v
set metadata = jsonb_set(v.metadata, '{ticket_numero}', to_jsonb(btrim(e.raw_row->>'ticket_numero')))
from public.exporter_sales_ingest as e
where e.granularity = 'transaction'
  and v.mall_id = e.mall_id
  and v.local_id = e.local_id
  and v.fecha = e.fecha_venta
  and v.factura_no = e.documento_numero
  and v.metadata->>'source' = 'exporter_webservice'
  and v.metadata->>'dedup_key' = e.dedup_key
  and nullif(btrim(v.metadata->>'ticket_numero'), '') is null
  and jsonb_typeof(e.raw_row->'ticket_numero') = 'string'
  and nullif(btrim(e.raw_row->>'ticket_numero'), '') is not null
  and btrim(e.raw_row->>'ticket_numero') <> v.factura_no;
