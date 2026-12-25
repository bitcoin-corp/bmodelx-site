-- bModelX shop for our own models: numbered copies, orders, download checks and sales totals.
-- NOT RUN. It needs the owner's yes and a backup first. Every table is server-only: RLS on, no policies, and the functions
-- are for the service role alone. Times are epoch milliseconds, as the shop code uses.
begin;

create table bmx3d_copies (
  id bigint generated always as identity primary key,
  slug text not null, k int not null check (k > 0), n int not null check (n >= k),
  outpoint text not null unique check (outpoint ~ '^[0-9a-f]{64}_[0-9]{1,6}$'),
  script text not null, master_id text not null, master_script text not null, licence_sha256 text not null,
  state text not null default 'free' check (state in ('free','held','sold','gone')),
  hold_until bigint not null default 0, order_id text,
  unique (slug, k)
);
create table bmx3d_orders (
  id text primary key check (id ~ '^[0-9a-f]{32}$'),
  copy_id bigint not null references bmx3d_copies(id), slug text not null, buyer_hash text not null, who text not null,
  sats bigint not null check (sats > 0), price_gbp numeric(10,2) not null, price_usd numeric(10,2) not null, licence_sha256 text not null,
  state text not null default 'reserved' check (state in ('reserved','signed','sold','lost')),
  created_at bigint not null, hold_until bigint not null, signed_at bigint, sold_at bigint, txid text
);
create index bmx3d_orders_copy on bmx3d_orders (copy_id);
create index bmx3d_orders_who on bmx3d_orders (who) where state = 'reserved';
-- One sale per copy, whatever else goes wrong.
create unique index bmx3d_orders_one_sale on bmx3d_orders (copy_id) where state = 'sold';
create table bmx3d_challenges (hash text primary key, slug text not null, until bigint not null);
create table bmx3d_hits (key text not null, at bigint not null);
create index bmx3d_hits_key on bmx3d_hits (key, at);
create table bmx3d_downloads (copy_id bigint not null references bmx3d_copies(id), at bigint not null);

alter table bmx3d_copies enable row level security;
alter table bmx3d_orders enable row level security;
alter table bmx3d_challenges enable row level security;
alter table bmx3d_hits enable row level security;
alter table bmx3d_downloads enable row level security;

create function bmx3d_add_copies(p_rows jsonb) returns int language sql as $$
  with x as (
    insert into bmx3d_copies (slug, k, n, outpoint, script, master_id, master_script, licence_sha256)
    select r->>'slug', (r->>'k')::int, (r->>'n')::int, r->>'outpoint', r->>'script', r->>'masterId', r->>'masterScript', r->>'licenceSha256'
    from jsonb_array_elements(p_rows) r returning 1)
  select count(*)::int from x $$;

create function bmx3d_stock(p_slug text, p_at bigint) returns jsonb language sql stable as $$
  select jsonb_build_object('total', count(*), 'left', count(*) filter (where state in ('free','held')),
    'held', count(*) filter (where state = 'held' and hold_until >= p_at)) from bmx3d_copies where slug = p_slug $$;

-- Hold the lowest free number. SKIP LOCKED: two buyers at once get two different copies.
create function bmx3d_reserve(p jsonb) returns jsonb language plpgsql as $$
declare c bmx3d_copies; o bmx3d_orders; t bigint := (p->>'at')::bigint;
begin
  perform pg_advisory_xact_lock(hashtext('bmx3d:' || (p->>'who')));
  if (select count(*) from bmx3d_orders where who = p->>'who' and state = 'reserved' and hold_until >= t) >= 3 then
    return '"TOO_MANY"'::jsonb;
  end if;
  select * into c from bmx3d_copies where slug = p->>'slug' and (state = 'free' or (state = 'held' and hold_until < t))
    order by k limit 1 for update skip locked;
  if not found then return null; end if;
  insert into bmx3d_orders (id, copy_id, slug, buyer_hash, who, sats, price_gbp, price_usd, licence_sha256, created_at, hold_until)
    values (p->>'id', c.id, c.slug, p->>'buyerHash', p->>'who', (p->>'sats')::bigint, (p->>'priceGbp')::numeric, (p->>'priceUsd')::numeric,
      p->>'licenceSha256', t, (p->>'until')::bigint) returning * into o;
  update bmx3d_copies set state = 'held', hold_until = o.hold_until, order_id = o.id where id = c.id returning * into c;
  return jsonb_build_object('order', to_jsonb(o), 'copy', to_jsonb(c));
end $$;

create function bmx3d_order(p_id text) returns jsonb language sql stable as $$ select to_jsonb(o) from bmx3d_orders o where id = p_id $$;
create function bmx3d_copy(p_id bigint) returns jsonb language sql stable as $$ select to_jsonb(c) from bmx3d_copies c where id = p_id $$;
create function bmx3d_copy_by_origin(p_slug text, p_outpoint text) returns jsonb language sql stable as $$
  select to_jsonb(c) from bmx3d_copies c where slug = p_slug and outpoint = p_outpoint $$;
create function bmx3d_copy_by_sale(p_slug text, p_txid text) returns jsonb language sql stable as $$
  select to_jsonb(c) from bmx3d_copies c join bmx3d_orders o on o.copy_id = c.id where o.slug = p_slug and o.txid = p_txid and o.state = 'sold' limit 1 $$;
create function bmx3d_signed_orders(p_copy bigint) returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(to_jsonb(o)), '[]'::jsonb) from bmx3d_orders o where copy_id = p_copy and state = 'signed' $$;

create function bmx3d_mark_signed(p_order text, p_copy bigint, p_at bigint, p_until bigint) returns boolean language plpgsql as $$
begin
  update bmx3d_copies set hold_until = p_until where id = p_copy and state = 'held' and order_id = p_order and hold_until >= p_at;
  if not found then return false; end if;
  update bmx3d_orders set state = 'signed', signed_at = p_at where id = p_order and copy_id = p_copy and state in ('reserved','signed');
  if not found then raise exception 'order and copy do not match'; end if;
  return true;
end $$;

create function bmx3d_mark_sold(p_order text, p_copy bigint, p_txid text, p_at bigint) returns void language plpgsql as $$
begin
  update bmx3d_copies set state = 'sold', order_id = p_order where id = p_copy and state <> 'sold';
  if not found then return; end if;
  update bmx3d_orders set state = 'sold', txid = p_txid, sold_at = p_at where id = p_order and copy_id = p_copy;
  if not found then raise exception 'order and copy do not match'; end if;
  update bmx3d_orders set state = 'lost' where copy_id = p_copy and id <> p_order and state <> 'sold';
end $$;

create function bmx3d_mark_gone(p_copy bigint) returns void language sql as $$ update bmx3d_copies set state = 'gone' where id = p_copy and state <> 'sold' $$;
create function bmx3d_drop_order(p_order text) returns void language plpgsql as $$
begin
  update bmx3d_orders set state = 'lost' where id = p_order and state = 'reserved';
  if found then update bmx3d_copies set state = 'free', hold_until = 0, order_id = null where order_id = p_order and state = 'held'; end if;
end $$;

create function bmx3d_add_challenge(p_hash text, p_slug text, p_until bigint) returns void language sql as $$
  insert into bmx3d_challenges values (p_hash, p_slug, p_until) $$;
create function bmx3d_use_challenge(p_hash text, p_slug text, p_at bigint) returns boolean language plpgsql as $$
declare c bmx3d_challenges;
begin
  delete from bmx3d_challenges where until < p_at - 86400000;
  delete from bmx3d_challenges where hash = p_hash returning * into c;
  return found and c.slug = p_slug and c.until >= p_at;
end $$;

create function bmx3d_hit(p_key text, p_max int, p_seconds int, p_at bigint) returns boolean language plpgsql as $$
begin
  perform pg_advisory_xact_lock(hashtext('bmx3d-hit:' || p_key));
  delete from bmx3d_hits where key = p_key and at <= p_at - p_seconds::bigint * 1000;
  if (select count(*) from bmx3d_hits where key = p_key) >= p_max then return false; end if;
  insert into bmx3d_hits values (p_key, p_at);
  return true;
end $$;
create function bmx3d_log_download(p_copy bigint, p_at bigint) returns void language sql as $$ insert into bmx3d_downloads values (p_copy, p_at) $$;

create function bmx3d_totals() returns jsonb language sql stable as $$
  select coalesce(jsonb_agg(t), '[]'::jsonb) from (
    select slug, count(*)::int as sold, sum(price_gbp) as gbp, sum(sats) as sats from bmx3d_orders where state = 'sold' group by slug) t $$;

do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = current_schema() and p.proname like 'bmx3d\_%' loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;
revoke all on bmx3d_copies, bmx3d_orders, bmx3d_challenges, bmx3d_hits, bmx3d_downloads from public, anon, authenticated;
grant select, insert, update, delete on bmx3d_copies, bmx3d_orders, bmx3d_challenges, bmx3d_hits, bmx3d_downloads to service_role;

commit;
