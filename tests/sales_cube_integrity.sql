-- psql -v ON_ERROR_STOP=1 -f tests/sales_cube_integrity.sql in an EMPTY disposable database.
-- The Supabase roles anon, authenticated and service_role must already exist.
begin;
create table public.ventas(mall_id uuid, local_id uuid, fecha date, factura_no text,
    metadata jsonb, total_bruto numeric, total_impuestos numeric, total_neto numeric);
create table public.system_audit_logs(mall_id uuid, accion text, created_at timestamptz, metadata jsonb);
create table public.logs_carga(id uuid default gen_random_uuid(), mall_id uuid, local_id uuid,
    batch_id text, estado text, fecha_hora timestamptz, metadata jsonb);
create table public.exporter_sales_ingest(mall_id uuid, local_id uuid, fecha_venta date,
    documento_numero text, dedup_key text, batch_id text, chunk_index int, chunk_total int,
    granularity text, resumen_id text, updated_at timestamptz, total_bruto numeric,
    total_impuesto numeric, total_neto numeric);
\ir ../supabase/migrations/20261221152000_sales_cube_integrity.sql
\ir ../supabase/migrations/20261221153258_sales_cube_integrity_plan.sql

insert into exporter_sales_ingest
select md5('mall')::uuid,md5('shop')::uuid,'2026-01-01',n::text,n::text,'batch',n,2,
       'transaction',null,'2026-01-02',v,0,v
from (values (1,75),(2,-75)) as r(n,v);
insert into ventas select mall_id,local_id,fecha_venta,documento_numero,
    jsonb_build_object('dedup_key',dedup_key),total_bruto,total_impuesto,total_neto
    from exporter_sales_ingest;
create temp view evidence as
select sales_cube_integrity(md5('mall')::uuid,array[md5('shop')::uuid],
    '2026-01-01','2026-01-01')->0 as e;
insert into logs_carga(mall_id,local_id,batch_id,estado,fecha_hora,metadata)
select md5('mall')::uuid,md5('shop')::uuid,'batch','exito',now(),
       jsonb_build_object('source','exporter_sync_ingest','chunk_index',1,'chunk_total',2,
          'part_valid',true,'batch_row_count',2,'records_received',1,'received_dates',array['2026-01-01'],
          'requested_start_date','2026-01-01','requested_end_date','2026-01-01');
do $$begin
    assert not has_function_privilege('anon','sales_cube_integrity(uuid,uuid[],date,date)','execute');
    assert not has_function_privilege('authenticated','sales_cube_integrity(uuid,uuid[],date,date)','execute');
    assert sales_cube_integrity(md5('other')::uuid,array[md5('shop')::uuid],
        '2026-01-01','2026-01-01')='[]'::jsonb;
    assert (select e->'stored'='[2,0,0,0]'::jsonb and e->>'differences' is null from evidence);
    -- Final part and a retry of the same part.
    insert into logs_carga(mall_id,local_id,batch_id,estado,fecha_hora,metadata)
    select mall_id,local_id,batch_id,estado,fecha_hora,metadata||'{"chunk_index":2}'::jsonb
    from logs_carga cross join generate_series(1,2);
    assert (select e->>'differences'='0' from evidence);
    update logs_carga set metadata=metadata||'{"batch_row_count":3}'::jsonb;
    assert (select e->'row_mismatches'='[[3,2]]'::jsonb from evidence);
    update logs_carga set metadata=metadata||'{"batch_row_count":2}'::jsonb;
    update ventas set total_neto=total_neto+sign(total_neto)*0.01;
    assert (select e->>'differences'='2' from evidence);
    update ventas set total_neto=total_bruto;
    update ventas set metadata='{}' where factura_no='2';
    assert (select e->>'differences' is null from evidence);
    delete from ventas where factura_no='2';
    assert (select e->>'differences'='1' from evidence);
    insert into system_audit_logs values(md5('mall')::uuid,'PURGE_DATA','2026-01-03',
        jsonb_build_object('request',jsonb_build_object('local_id',md5('shop')::uuid,
           'fecha_inicio','2026-01-01','fecha_fin','2026-01-01')));
    assert (select e->>'differences' is null from evidence);
    update exporter_sales_ingest set updated_at='2026-01-04';
    assert (select e->>'differences'='1' from evidence);
end$$;
rollback;
