-- Run with psql -v ON_ERROR_STOP=1 in an empty disposable DB with Supabase roles.
begin;
create table malls(id uuid, timezone text);
create table locales(id uuid, mall_id uuid, created_at timestamptz, sftp_host text, sftp_protocol text);
create table exporter_webservice_configs(mall_id uuid, local_id uuid, enabled boolean);
create table client_portal_grants(local_id uuid);
create table ventas(mall_id uuid, local_id uuid, fecha date);
create table logs_carga(id uuid default gen_random_uuid(), mall_id uuid, local_id uuid,
    fecha_hora timestamptz, estado text, metadata jsonb, records_processed int, canal text);
create table exporter_sales_ingest(mall_id uuid, local_id uuid, fecha_venta date);
\ir ../supabase/migrations/20261222141000_sales_cube_history.sql

do $$
declare
    m uuid := gen_random_uuid();
    l uuid := gen_random_uuid();
    other uuid := gen_random_uuid();
    r jsonb;
begin
    insert into malls values(m,'America/Santo_Domingo');
    insert into locales values(l,m,'2026-12-02 02:00Z','private-host','FTP');
    insert into ventas values(m,l,'2026-11-14'), (other,l,'2026-11-30'), (m,l,'2027-01-01');
    insert into exporter_sales_ingest values(m,l,'2026-12-02'), (m,l,'2026-12-16'), (other,l,'2026-12-01');
    insert into logs_carga(mall_id,local_id,fecha_hora,estado,metadata,records_processed,canal) values
        (m,l,'2026-12-05 01:00Z','exito','{"source":"exporter_sync_ingest","ventas_updated":310,"ventas_inserted":0,"received":310}',310,'WebService'),
        (m,l,'2026-12-06 10:00Z','exito','{"source":"exporter_sync_ingest","probe":true}',0,'WebService'),
        (m,l,'2026-12-07 10:00Z','exito','{"reason":"no_new_file"}',0,'FTP'),
        (m,l,'2026-12-23 04:00Z','exito','{}',1,'FTP');
    r := sales_cube_history(m,array[l,other],'2026-12-01','2026-12-22');
    assert not r ? other::text and r::text not like '%private-host%';
    r := r->l::text;
    assert r->>'previous_sale' = '2026-11-14' and r->>'registered' = '2026-12-01';
    assert r->>'receipt' = '2026-12-04' and r->>'channel' = 'MsExportador';
    assert r#>>'{activity,2026-12-04,updated}' = '310';
    assert r->>'range_start' = '2026-12-02' and r->>'range_end' = '2026-12-16';
    assert sales_cube_history(other,array[l],'2026-12-01','2026-12-22') = '{}'::jsonb;
    assert not has_function_privilege('authenticated','sales_cube_history(uuid,uuid[],date,date)','execute');
    assert not has_function_privilege('anon','sales_cube_history(uuid,uuid[],date,date)','execute');
    assert has_function_privilege('service_role','sales_cube_history(uuid,uuid[],date,date)','execute');
end $$;
rollback;
