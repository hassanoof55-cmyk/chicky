-- Optional sidecar to the confirmed-order outbox. No backfill.
begin;
create table if not exists public.chicky_meta_delivery(
 order_id text primary key references public.chicky_analytics_context(order_id) on delete cascade,
 fbp text, fbc text, ua text, sent boolean not null default false,
 due timestamptz not null default now(), attempts int not null default 0
);
alter table public.chicky_meta_delivery enable row level security;
revoke all on public.chicky_meta_delivery from public, anon, authenticated;
create or replace function public.attach_chicky_meta(p_token uuid,p_fbp text,p_fbc text,p_ua text)
returns void language sql security definer set search_path='' as $$
 insert into public.chicky_meta_delivery(order_id,fbp,fbc,ua)
 select c.order_id,p_fbp,p_fbc,p_ua from public.chicky_analytics_context c
 where c.revoke_token=p_token and c.consented and c.created_at>now()-interval '10 minutes'
 and p_fbp ~ '^fb\.[0-9]\.[0-9]{13}\.[0-9]{1,24}$'
 and (p_fbc is null or p_fbc ~ '^fb\.[0-9]\.[0-9]{13}\.[A-Za-z0-9_-]{1,500}$')
 and length(p_ua) between 1 and 512 and p_ua !~ '[[:cntrl:]]'
 on conflict do nothing;
$$;
create or replace function public.chicky_meta_worker(p_worker_token text,p_done text default null)
returns setof jsonb language plpgsql security definer set search_path='' as $$
begin
 if length(p_worker_token) is distinct from 64 or not exists (
 select 1 from public.chicky_analytics_worker_config c where c.id and
 c.token_hash=encode(sha256(convert_to(p_worker_token,'UTF8')),'hex')) then
 raise exception 'Unauthorized' using errcode='42501'; end if;
 if p_done is not null then
 update public.chicky_meta_delivery set sent=true,fbp=null,fbc=null,ua=null where order_id=p_done;
 return;
 end if;
 delete from public.chicky_meta_delivery m using public.chicky_analytics_context c
 where m.order_id=c.order_id and (not c.consented or c.created_at<now()-interval '72 hours');
 return query with batch as (
 select m.order_id,q.payload->'params' as params,extract(epoch from q.created_at)::bigint as ts
 from public.chicky_meta_delivery m join public.chicky_analytics_outbox q using(order_id)
 join public.chicky_analytics_context c using(order_id) join public.orders o on o.id=m.order_id
 where not m.sent and m.due<=now() and m.attempts<12 and c.consented and o.status='completed'
 order by m.due limit 10 for update of m skip locked
 ), leased as (
 update public.chicky_meta_delivery m set attempts=attempts+1,
 due=now()+make_interval(mins=>least(60,2^least(m.attempts+1,6))::int)
 from batch b where b.order_id=m.order_id
 returning m.order_id,m.fbp,m.fbc,m.ua,b.ts,b.params)
 select to_jsonb(l) from leased l;
end $$;
revoke all on function public.attach_chicky_meta(uuid,text,text,text),public.chicky_meta_worker(text,text) from public;
grant execute on function public.attach_chicky_meta(uuid,text,text,text),public.chicky_meta_worker(text,text) to anon;
notify pgrst,'reload schema';
commit;
