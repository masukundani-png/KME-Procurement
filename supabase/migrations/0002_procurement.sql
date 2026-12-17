-- KME Procurement: suppliers, requisitions, purchase orders and goods received.
-- Approval limits, self-approval, receiving and payment rules are enforced here, not just in the app.

create table if not exists public.proc_suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  contact text not null default '',
  email text not null default '',
  category text not null default 'General',
  terms_days int not null default 30 check (terms_days between 0 and 365),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index if not exists proc_suppliers_name_idx on public.proc_suppliers (lower(trim(name)));

create table if not exists public.proc_requisitions (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity,
  requester_id uuid references public.profiles (id),
  supplier_id uuid not null references public.proc_suppliers (id),
  description text not null check (length(trim(description)) > 0),
  sku text not null default '',
  qty int not null check (qty > 0),
  unit_cost numeric(14,2) not null check (unit_cost > 0),
  total numeric(14,2) not null default 0,
  justification text not null check (length(trim(justification)) > 0),
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected', 'Ordered')),
  created_at timestamptz not null default now(),
  decided_by uuid references public.profiles (id),
  decided_at timestamptz,
  decision_note text
);

create table if not exists public.proc_orders (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity,
  requisition_id uuid not null unique references public.proc_requisitions (id),
  supplier_id uuid not null references public.proc_suppliers (id),
  description text not null default '',
  sku text not null default '',
  qty int not null default 1,
  received int not null default 0,
  unit_cost numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  status text not null default 'Issued' check (status in ('Issued', 'Part received', 'Received', 'Cancelled')),
  issued_on date not null default current_date,
  due_on date not null default current_date,
  paid boolean not null default false,
  paid_on date
);

create table if not exists public.proc_receipts (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.proc_orders (id),
  sku text not null default '',
  qty int not null check (qty > 0),
  received_at timestamptz not null default now(),
  by_id uuid references public.profiles (id)
);
create index if not exists proc_receipts_order_idx on public.proc_receipts (order_id);

create or replace function public.proc_supplier_guard() returns trigger
language plpgsql as
$$
begin
  if tg_op = 'UPDATE' then
    new.created_at := old.created_at;
    if old.active and not new.active and exists (select 1 from public.proc_orders where supplier_id = new.id and status in ('Issued', 'Part received')) then
      raise exception 'This supplier has open purchase orders. Receive or cancel them first.';
    end if;
  end if;
  return new;
end
$$;
drop trigger if exists proc_supplier_guard on public.proc_suppliers;
create trigger proc_supplier_guard before insert or update on public.proc_suppliers for each row execute function public.proc_supplier_guard();

-- Managers approve up to R10,000; anything larger needs the Owner. Nobody decides their own requisition.
create or replace function public.proc_requisition_guard() returns trigger
language plpgsql as
$$
declare sup public.proc_suppliers;
begin
  if tg_op = 'INSERT' then
    select * into sup from public.proc_suppliers where id = new.supplier_id;
    if not found or not sup.active then raise exception 'That supplier is inactive.'; end if;
    new.requester_id := auth.uid(); new.status := 'Pending';
    new.total := round(new.qty * new.unit_cost, 2);
    new.created_at := now(); new.decided_by := null; new.decided_at := null; new.decision_note := null;
    return new;
  end if;

  if coalesce(current_setting('kme.ordering', true), '') = 'on' and old.status = 'Approved' and new.status = 'Ordered' then
    new := old; new.status := 'Ordered';
    return new;
  end if;
  if old.status <> 'Pending' then raise exception 'This requisition has already been decided.'; end if;
  new.number := old.number; new.requester_id := old.requester_id; new.supplier_id := old.supplier_id; new.description := old.description;
  new.sku := old.sku; new.qty := old.qty; new.unit_cost := old.unit_cost; new.total := old.total; new.justification := old.justification; new.created_at := old.created_at;
  if new.status not in ('Approved', 'Rejected') then raise exception 'A pending requisition can only be approved or rejected.'; end if;
  if old.requester_id = auth.uid() then raise exception 'You cannot decide your own requisition. Another approver must.'; end if;
  if new.status = 'Approved' and old.total > 10000 and not public.is_owner() then raise exception 'Requisitions above R10,000 need the Owner to approve.'; end if;
  if new.status = 'Rejected' and nullif(trim(coalesce(new.decision_note, '')), '') is null then raise exception 'Give a reason for rejecting.'; end if;
  new.decided_by := auth.uid(); new.decided_at := now(); new.decision_note := trim(coalesce(new.decision_note, ''));
  return new;
end
$$;
drop trigger if exists proc_requisition_guard on public.proc_requisitions;
create trigger proc_requisition_guard before insert or update on public.proc_requisitions for each row execute function public.proc_requisition_guard();

-- A purchase order can only come from an approved requisition. Its details are copied from there, never from the browser.
create or replace function public.proc_order_guard() returns trigger
language plpgsql as
$$
declare r public.proc_requisitions; sup public.proc_suppliers;
begin
  if tg_op = 'INSERT' then
    select * into r from public.proc_requisitions where id = new.requisition_id for update;
    if not found then raise exception 'Requisition not found.'; end if;
    if r.status <> 'Approved' then raise exception 'Only an approved requisition can become a purchase order.'; end if;
    select * into sup from public.proc_suppliers where id = r.supplier_id;
    if not sup.active then raise exception 'That supplier is inactive.'; end if;
    new.supplier_id := r.supplier_id; new.description := r.description; new.sku := r.sku; new.qty := r.qty; new.received := 0;
    new.unit_cost := r.unit_cost; new.total := r.total; new.status := 'Issued'; new.issued_on := current_date;
    new.due_on := current_date + sup.terms_days; new.paid := false; new.paid_on := null;
    perform set_config('kme.ordering', 'on', true);
    update public.proc_requisitions set status = 'Ordered' where id = r.id;
    perform set_config('kme.ordering', 'off', true);
    return new;
  end if;

  if coalesce(current_setting('kme.receiving', true), '') = 'on' then return new; end if;
  -- Only cancelling and marking paid are allowed by hand; everything else is frozen.
  if new.status <> old.status then
    if not (old.status = 'Issued' and new.status = 'Cancelled') then
      raise exception 'Only an order with nothing received can be cancelled.';
    end if;
  end if;
  if new.paid and not old.paid then
    if old.status <> 'Received' then raise exception 'Pay only after all goods are received.'; end if;
    new.paid_on := current_date;
  elsif new.paid <> old.paid then
    raise exception 'This order is already paid.';
  end if;
  new.number := old.number; new.requisition_id := old.requisition_id; new.supplier_id := old.supplier_id; new.description := old.description; new.sku := old.sku;
  new.qty := old.qty; new.received := old.received; new.unit_cost := old.unit_cost; new.total := old.total; new.issued_on := old.issued_on; new.due_on := old.due_on;
  if not new.paid then new.paid_on := old.paid_on; end if;
  return new;
end
$$;
drop trigger if exists proc_order_guard on public.proc_orders;
create trigger proc_order_guard before insert or update on public.proc_orders for each row execute function public.proc_order_guard();

-- Receiving goods updates the order itself, so the quantities cannot be edited directly.
create or replace function public.proc_receipt_guard() returns trigger
language plpgsql as
$$
declare o public.proc_orders; got int;
begin
  select * into o from public.proc_orders where id = new.order_id for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status not in ('Issued', 'Part received') then raise exception 'Only an open order can receive goods.'; end if;
  if new.qty > o.qty - o.received then raise exception 'Only % still to receive on this order.', o.qty - o.received; end if;
  new.sku := o.sku; new.by_id := auth.uid(); new.received_at := now();
  got := o.received + new.qty;
  perform set_config('kme.receiving', 'on', true);
  update public.proc_orders set received = got, status = case when got = o.qty then 'Received' else 'Part received' end where id = o.id;
  perform set_config('kme.receiving', 'off', true);
  return new;
end
$$;
drop trigger if exists proc_receipt_guard on public.proc_receipts;
create trigger proc_receipt_guard before insert on public.proc_receipts for each row execute function public.proc_receipt_guard();

do $$
declare t text;
begin
  foreach t in array array['proc_suppliers', 'proc_requisitions', 'proc_orders', 'proc_receipts'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "staff read" on public.%I', t);
    execute format('create policy "staff read" on public.%I for select to authenticated using (public.is_staff())', t);
    execute format('drop policy if exists "staff add" on public.%I', t);
    execute format('create policy "staff add" on public.%I for insert to authenticated with check (public.is_staff())', t);
  end loop;
  foreach t in array array['proc_suppliers', 'proc_requisitions', 'proc_orders'] loop
    execute format('drop policy if exists "staff edit" on public.%I', t);
    execute format('create policy "staff edit" on public.%I for update to authenticated using (public.is_staff()) with check (public.is_staff())', t);
  end loop;
end $$;
grant select, insert, update on public.proc_suppliers, public.proc_requisitions, public.proc_orders to authenticated;
grant select, insert on public.proc_receipts to authenticated;

-- Live updates for other people's browsers (only if the realtime publication exists).
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.proc_suppliers, public.proc_requisitions, public.proc_orders, public.proc_receipts;
  end if;
exception when duplicate_object then null;
end $$;
