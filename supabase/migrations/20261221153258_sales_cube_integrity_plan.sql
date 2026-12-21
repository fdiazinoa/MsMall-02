-- Avoid repeated scans of the materialized sales rows in the generic RPC plan.
-- Revert with ALTER FUNCTION public.sales_cube_integrity(uuid,uuid[],date,date) RESET enable_nestloop.
alter function public.sales_cube_integrity(uuid,uuid[],date,date)
    set enable_nestloop = off;
