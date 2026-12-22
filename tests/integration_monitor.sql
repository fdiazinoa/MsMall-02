-- psql -v ON_ERROR_STOP=1 in an empty disposable database with Supabase roles.
begin;
create table malls(id uuid, nombre text, timezone text);
create table locales(id uuid, mall_id uuid, nombre text, activo boolean, created_at timestamptz,
                     sftp_host text, sftp_protocol text, sftp_port int, file_type text);
create table ventas(mall_id uuid, local_id uuid, fecha date);
create table exporter_webservice_configs(mall_id uuid, local_id uuid, enabled boolean);
create table client_portal_grants(local_id uuid);
create table logs_carga(id uuid default gen_random_uuid(), mall_id uuid, local_id uuid,
    fecha_hora timestamptz, estado text, metadata jsonb, records_processed int, canal text);
\ir ../supabase/migrations/20261222143500_integration_monitor.sql

do $$
declare
    m uuid := gen_random_uuid();
    other uuid := gen_random_uuid();
    today date := (statement_timestamp() at time zone 'America/Santo_Domingo')::date;
    r jsonb;
    s jsonb;
begin
    insert into malls values(m,'Centro','America/Santo_Domingo'),(other,'Otro','UTC');
    insert into locales select gen_random_uuid(),m,n::text,n<=2,now(),'private-host','FTP',21,'CSV'
        from generate_series(1,3) n;
    insert into ventas select m,id,today-2 from locales;
    insert into ventas select other,id,today from locales;
    insert into ventas select m,id,today+1 from locales;
    insert into logs_carga(mall_id,local_id,fecha_hora,estado,metadata,records_processed,canal)
        select m,id,((today-n)::timestamp at time zone 'America/Santo_Domingo'),'error',
               '{"connection_error":"private-message"}',0,'FTP' from locales cross join generate_series(0,7) n;
    insert into logs_carga(mall_id,local_id,fecha_hora,estado,metadata,records_processed,canal)
        select m,id,now()-interval '1 minute','exito','{"probe":true}',1,'API' from locales;
    r := integration_monitor(m);
    assert jsonb_array_length(r->'rows')=2;
    assert not r::text like '%private%';
    s := r->'rows'->0;
    assert s->>'last_sale'=(today-2)::text and s->>'affected'='2';
    assert s->>'incident_days'='7' and s->>'incidents'='7' and s->>'issue'='Conexión';
    assert s->>'last_receipt' is null and s->>'channel'='FTP';
    assert integration_monitor(other)->'rows'='[]'::jsonb;
    assert not has_function_privilege('anon','integration_monitor(uuid)','execute');
    assert not has_function_privilege('authenticated','integration_monitor(uuid)','execute');
    assert has_function_privilege('service_role','integration_monitor(uuid)','execute');
end $$;
rollback;
