-- Context only. Never infer an expected delivery date from execution timestamps.
create or replace function public.sales_cube_history(
    p_mall uuid, p_locals uuid[], p_start date, p_end date
) returns jsonb language sql stable security invoker set search_path = '' as $$
with shops as (
    select l.id, m.timezone as zone, (l.created_at at time zone m.timezone)::date as registered,
           case when nullif(trim(l.sftp_host), '') is not null then l.sftp_protocol end as remote,
           exists(select from public.exporter_webservice_configs w
                  where w.mall_id = p_mall and w.local_id = l.id and w.enabled) as web,
           exists(select from public.client_portal_grants g where g.local_id = l.id) as portal
    from public.locales l join public.malls m on m.id = l.mall_id
    where l.mall_id = p_mall and l.id = any(p_locals) and p_start <= p_end
), history as (
    select s.id, s.registered, s.remote, s.web, s.portal,
           (select min(v.fecha) from public.ventas v
            where v.mall_id = p_mall and v.local_id = s.id and v.fecha <= p_end) as first_sale,
           (select max(v.fecha) from public.ventas v
            where v.mall_id = p_mall and v.local_id = s.id and v.fecha < p_start) as previous_sale,
           last_event.receipt, last_event.channel, ws.activity, sales.range_start, sales.range_end
    from shops s
    left join lateral (
        select (c.fecha_hora at time zone s.zone)::date as receipt,
               case when c.metadata->>'source' = 'exporter_sync_ingest' then 'MsExportador'
                    else c.canal::text end as channel
        from public.logs_carga c
        where c.mall_id = p_mall and c.local_id = s.id
          and c.fecha_hora < ((p_end + 1)::timestamp at time zone s.zone)
          and c.estado = 'exito' and coalesce(c.metadata->>'probe','false') = 'false'
          and coalesce(c.metadata->>'reason','') <> 'no_new_file'
          and (c.records_processed > 0 or c.metadata->>'source' = 'exporter_sync_ingest')
        order by c.fecha_hora desc, c.id desc limit 1
    ) last_event on true
    left join lateral (
        select jsonb_object_agg(d.day, jsonb_build_object(
            'updated', d.updated, 'inserted', d.inserted, 'received', d.received)) as activity
        from (
            select (c.fecha_hora at time zone s.zone)::date as day,
                   sum((c.metadata->>'ventas_updated')::bigint) as updated,
                   sum((c.metadata->>'ventas_inserted')::bigint) as inserted,
                   sum((c.metadata->>'received')::bigint) as received
            from public.logs_carga c
            where c.mall_id = p_mall and c.local_id = s.id
              and c.fecha_hora >= (p_start::timestamp at time zone s.zone)
              and c.fecha_hora < ((p_end + 1)::timestamp at time zone s.zone)
              and c.estado = 'exito' and c.metadata->>'source' = 'exporter_sync_ingest'
              and coalesce(c.metadata->>'probe','false') = 'false'
              and c.metadata->>'received' ~ '^[0-9]{1,12}$'
              and c.metadata->>'ventas_updated' ~ '^[0-9]{1,12}$'
              and c.metadata->>'ventas_inserted' ~ '^[0-9]{1,12}$'
            group by 1
        ) d
    ) ws on true
    left join lateral (
        select min(i.fecha_venta) as range_start, max(i.fecha_venta) as range_end
        from public.exporter_sales_ingest i
        where i.mall_id = p_mall and i.local_id = s.id and i.fecha_venta between p_start and p_end
    ) sales on true
)
select coalesce(jsonb_object_agg(id, jsonb_strip_nulls(to_jsonb(history) - 'id')), '{}'::jsonb)
from history;
$$;
revoke execute on function public.sales_cube_history(uuid,uuid[],date,date) from public, anon, authenticated;
grant execute on function public.sales_cube_history(uuid,uuid[],date,date) to service_role;
