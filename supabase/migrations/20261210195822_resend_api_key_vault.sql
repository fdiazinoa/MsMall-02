begin;

create schema if not exists vault;
create extension if not exists supabase_vault with schema vault;

create schema if not exists msmall_messaging_private;
revoke all on schema msmall_messaging_private from public, anon, authenticated;
grant usage on schema msmall_messaging_private to service_role;

create or replace function msmall_messaging_private.resend_api_key(new_key text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    secret_name constant text := 'msmall_resend_api_key';
    secret_id uuid;
    stored_key text;
begin
    if new_key is null then
        select decrypted_secret into stored_key
        from vault.decrypted_secrets
        where name = secret_name;
        return stored_key;
    end if;

    if length(new_key) > 256 or new_key !~ '^re_[A-Za-z0-9_-]+$' then
        raise exception 'Invalid Resend API key format' using errcode = '22023';
    end if;

    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(secret_name, 0));
    select id into secret_id from vault.secrets where name = secret_name;
    if secret_id is null then
        perform vault.create_secret(new_key, secret_name);
    else
        perform vault.update_secret(secret_id, new_key);
    end if;
    return null;
end;
$$;

create or replace function public.msmall_resend_api_key(new_key text default null)
returns text
language sql
security invoker
set search_path = ''
as $$
    select msmall_messaging_private.resend_api_key(new_key);
$$;

revoke all on function msmall_messaging_private.resend_api_key(text) from public, anon, authenticated;
revoke all on function public.msmall_resend_api_key(text) from public, anon, authenticated;
grant execute on function msmall_messaging_private.resend_api_key(text) to service_role;
grant execute on function public.msmall_resend_api_key(text) to service_role;

notify pgrst, 'reload schema';
commit;
