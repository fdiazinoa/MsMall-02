-- One snapshot per mall. No network requests or writes. Never expose paths, hosts or raw errors.
create or replace function public.integration_monitor(p_mall uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
with clock as (
    select nombre as mall_name, coalesce(nullif(timezone,''),'UTC') zone,
           statement_timestamp() at time zone coalesce(nullif(timezone,''),'UTC') as cutoff
    from public.malls where id = p_mall
), shops as materialized (
    select l.id, l.nombre, (l.created_at at time zone t.zone)::date as registered,
           nullif(lower(trim(l.sftp_host)), '') as destination, l.sftp_protocol as protocol, l.sftp_port as port,
           case when nullif(trim(l.sftp_host),'') is not null then
              case when l.file_type='JSON' then 'JSON' else coalesce(l.sftp_protocol,'Remoto') end end as remote,
           exists(select from public.exporter_webservice_configs w
                  where w.mall_id = p_mall and w.local_id = l.id and w.enabled) as web,
           exists(select from public.client_portal_grants g where g.local_id = l.id) as portal,
           (select max(v.fecha) from public.ventas v where v.mall_id=p_mall and v.local_id=l.id
              and v.fecha <= t.cutoff::date) as last_sale
    from public.locales l cross join clock t where l.mall_id=p_mall and l.activo
), events as materialized (
    select c.local_id, c.fecha_hora at time zone t.zone as at_local,
           case when c.metadata->>'source'='exporter_sync_ingest' then 'MsExportador'
                when c.canal in ('FTP','SFTP','API','Manual','Portal','WebService') then c.canal::text
                else 'Otro' end as channel,
           case when c.estado in ('error','parcial','no_encontrado') then
             case when nullif(c.metadata->>'connection_error','') is not null
                         and c.metadata->>'connection_error'<>'false' then 'Conexión'
                  when c.metadata->>'exception' like '550 Cannot create a file when that file already exists%' then 'Conflicto FTP 550'
                  when c.metadata->>'post_process_action' is not null then 'Posprocesamiento'
                  when c.metadata->>'zero_data_reason' in ('empty_file','headers_only') then 'Archivo vacío'
                  when c.metadata->>'zero_data_reason'='all_rows_rejected' then 'Filas rechazadas'
                  when c.estado='parcial' then 'Carga parcial'
                  when c.estado='no_encontrado' then 'Archivo no encontrado'
                  else 'Error de carga' end end as issue,
           c.estado='exito' and coalesce(c.metadata->>'reason','') <> 'no_new_file'
             and (c.records_processed>0 or c.metadata->>'source'='exporter_sync_ingest') as receipt,
           c.metadata->>'reason'='no_new_file' as no_file,
           c.metadata->>'duplicate_skipped' ~ '^[1-9]' as duplicates
    from public.logs_carga c join shops s on s.id=c.local_id cross join clock t
    where c.mall_id=p_mall and c.fecha_hora >= ((t.cutoff::date-60)::timestamp at time zone t.zone)
      and c.fecha_hora <= statement_timestamp() and coalesce(c.metadata->>'probe','false')<>'true'
), recent as (
    select e.*, at_local::date>=t.cutoff::date-6 as week from events e cross join clock t
), stats as (
    select local_id, max(at_local) filter(where receipt) as last_receipt,
           array_agg(distinct at_local::date order by at_local::date)
              filter(where receipt and at_local::date<t.cutoff::date) as delivery_days,
           count(*) filter(where issue is not null and week) as incidents,
           count(distinct at_local::date) filter(where issue is not null and week) as incident_days,
           count(*) filter(where no_file and week) as no_file_count,
           count(*) filter(where duplicates and week) as duplicates_count,
           count(*) filter(where issue='Conexión' and week and channel in ('FTP','SFTP')) as connection_count
    from recent cross join clock t group by local_id
), failures as (
    select distinct on (local_id) local_id, issue, channel as issue_channel, at_local as last_issue
    from events where issue is not null order by local_id, at_local desc, issue
), shared as (
    select destination, protocol, port, count(*) as affected from shops join stats on id=local_id
    where destination is not null and connection_count>0 group by 1,2,3
), summary as (
    select s.id,s.nombre,s.registered,s.remote,s.web,s.portal,s.last_sale,
           latest.last_event,latest.channel,a.last_receipt,a.delivery_days,a.incidents,a.incident_days,
           a.no_file_count,a.duplicates_count,a.connection_count,f.issue,f.issue_channel,f.last_issue,
           case when a.connection_count>0 then h.affected end as affected
    from shops s cross join clock t
    left join stats a on a.local_id=s.id left join failures f on f.local_id=s.id
    left join shared h using(destination, protocol, port)
    left join lateral (
        select c.fecha_hora at time zone t.zone as last_event,
               case when c.metadata->>'source'='exporter_sync_ingest' then 'MsExportador'
                    when c.canal in ('FTP','SFTP','API','Manual','Portal','WebService') then c.canal::text
                    else 'Otro' end as channel
        from public.logs_carga c where c.mall_id=p_mall and c.local_id=s.id
          and c.fecha_hora<=statement_timestamp() and coalesce(c.metadata->>'probe','false')<>'true'
        order by c.fecha_hora desc,c.id desc limit 1
    ) latest on true
)
select jsonb_build_object('mall',mall_name,'cutoff',cutoff,'zone',zone,'rows',
    coalesce((select jsonb_agg(to_jsonb(summary)) from summary),'[]'::jsonb)) from clock;
$$;
revoke execute on function public.integration_monitor(uuid) from public, anon, authenticated;
grant execute on function public.integration_monitor(uuid) to service_role;
