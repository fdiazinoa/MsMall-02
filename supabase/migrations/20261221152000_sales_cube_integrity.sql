-- Aggregate within the requested tenant. Never expose individual invoices or payloads.
create or replace function public.sales_cube_integrity(
    p_mall uuid, p_locals uuid[], p_start date, p_end date
) returns jsonb language sql stable security invoker set search_path = '' as $$
with purges as (
    select created_at, metadata->'request' as req
    from public.system_audit_logs
    where mall_id = p_mall and accion = 'PURGE_DATA' and metadata->'request' is not null
), incoming as (
    select i.local_id, i.fecha_venta as day, i.dedup_key, i.batch_id, i.granularity, i.updated_at,
           case when i.granularity = 'daily' then 'WS-DAILY:' || coalesce(i.resumen_id,i.documento_numero)
                else i.documento_numero end as invoice,
           i.total_bruto as gross, i.total_impuesto as tax, i.total_neto as net
    from public.exporter_sales_ingest i
    where i.mall_id = p_mall and i.local_id = any(p_locals) and i.fecha_venta between p_start and p_end
      and not exists (
          select 1 from purges p where p.created_at >= i.updated_at
            and p.req->>'local_id' = i.local_id::text
            and (p.req->>'fecha_inicio' is null or p.req->>'fecha_inicio' <= i.fecha_venta::text)
            and (p.req->>'fecha_fin' is null or p.req->>'fecha_fin' >= i.fecha_venta::text)
      )
), saved as (
    select local_id, fecha as day, factura_no as invoice, metadata->>'dedup_key' as sale_key,
           total_bruto as gross, total_impuestos as tax, total_neto as net,
           -- Same gross/net orientation as the ERP. This is not a reconciliation tolerance.
           abs(total_bruto-total_neto-coalesce(total_impuestos,0)) + 0.05
             < abs(total_neto-total_bruto-coalesce(total_impuestos,0)) as swapped
    from public.ventas
    where mall_id = p_mall and local_id = any(p_locals) and fecha between p_start and p_end
), daily as (
    select local_id, day,
           jsonb_build_array(count(*),sum(case when swapped then net else gross end),
                             sum(tax),sum(case when swapped then gross else net end)) as stored
    from saved group by local_id, day
), batches as (
    select distinct local_id, batch_id from incoming
), parts as (
    select distinct on (l.local_id,l.batch_id,l.metadata->>'chunk_index')
           l.local_id,l.batch_id,l.metadata as m,l.estado
    from public.logs_carga l join batches b using(local_id,batch_id)
    where l.mall_id=p_mall and l.metadata->>'source'='exporter_sync_ingest'
    order by l.local_id,l.batch_id,l.metadata->>'chunk_index',l.fecha_hora desc,l.id desc
), complete as (
    select local_id,batch_id,
           min((m->>'batch_row_count')::int) as declared_rows,
           sum((m->>'records_received')::int) as actual_rows,
           bool_and(coalesce(m->>'requested_start_date' = m->>'requested_end_date'
               and m->'received_dates' = jsonb_build_array(m->>'requested_start_date'), false)) as one_day
    from parts
    group by local_id,batch_id
    having bool_and(estado='exito' and m @> '{"part_valid":true}')
       and min((m->>'chunk_index')::int)=1 and max((m->>'chunk_index')::int)=count(*)
       and min((m->>'chunk_total')::int)=count(*) and max((m->>'chunk_total')::int)=count(*)
       and count(m->>'batch_row_count')=count(*)
       and min((m->>'batch_row_count')::int)=max((m->>'batch_row_count')::int)
), versions as (
    -- Promotion upserts on local/day/invoice, even when the document type changes.
    select i.*, row_number() over w as position, lead(updated_at) over w as previous_at
    from incoming i
    window w as (partition by local_id,day,invoice order by updated_at desc)
), matched as (
    select i.*, s.sale_key, s.gross as saved_gross,s.tax as saved_tax,s.net as saved_net,
           coalesce(c.declared_rows=c.actual_rows or c.one_day,false) as confirmed,
           case when c.one_day and c.declared_rows<>c.actual_rows
                then jsonb_build_array(c.declared_rows,c.actual_rows) end as row_mismatch
    from versions i left join saved s using(local_id,day,invoice)
    left join complete c using(local_id,batch_id)
    where i.position=1
), unlinked as (
    select distinct s.local_id,s.day from saved s
    left join matched k on k.local_id=s.local_id and k.day=s.day
        and k.dedup_key=s.sale_key and k.invoice=s.invoice
    where k.dedup_key is null
), reconciled as (
    select local_id,day,
           jsonb_agg(distinct row_mismatch) filter (where row_mismatch is not null) as row_mismatches,
           jsonb_build_array(count(*),sum(gross),sum(tax),sum(net)) as received,
           jsonb_build_array(count(sale_key),coalesce(sum(saved_gross),0),
                             coalesce(sum(saved_tax),0),coalesce(sum(saved_net),0)) as promoted,
           count(*) filter (where sale_key is null or
             (gross,tax,net) is distinct from (round(saved_gross,2),round(saved_tax,2),round(saved_net,2))) as differences
    from matched m left join unlinked u using(local_id,day)
    where u.local_id is null
    group by local_id,day
    having bool_and(confirmed and previous_at is distinct from updated_at)
       and count(distinct granularity)=1
)
select coalesce(jsonb_agg(to_jsonb(result)), '[]') from (
    select * from daily full join reconciled using(local_id,day)
) result
$$;
revoke execute on function public.sales_cube_integrity(uuid,uuid[],date,date) from public, anon, authenticated;
grant execute on function public.sales_cube_integrity(uuid,uuid[],date,date) to service_role;
