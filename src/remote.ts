import type { Db, Order, Receipt, Requisition, Supplier } from './types';

/** Reads and writes Supabase. The pure rules in procurement.ts decide what is allowed; the database enforces it again. */
export interface Profile {
  id: string;
  name: string;
}
export interface Query<T = unknown> extends PromiseLike<{ data: T | null; error: { message: string } | null }> {
  select(cols?: string): Query<T>;
  order(col: string, o?: { ascending: boolean }): Query<T>;
  eq(col: string, v: string): Query<T>;
  insert(rows: object | object[]): Query<T>;
  update(row: object): Query<T>;
}
export interface Client {
  from(table: string): Query;
}

const pad = (n: number) => String(n).padStart(4, '0');

interface SupplierRow { id: string; name: string; contact: string; email: string; category: string; terms_days: number; active: boolean }
interface ReqRow { id: string; number: number; requester_id: string | null; supplier_id: string; description: string; sku: string; qty: number; unit_cost: number | string; total: number | string; justification: string; status: Requisition['status']; created_at: string; decided_by: string | null; decided_at: string | null; decision_note: string | null }
interface OrderRow { id: string; number: number; requisition_id: string; supplier_id: string; description: string; sku: string; qty: number; received: number; unit_cost: number | string; total: number | string; status: Order['status']; issued_on: string; due_on: string; paid: boolean; paid_on: string | null }
interface ReceiptRow { id: string; order_id: string; sku: string; qty: number; received_at: string; by_id: string | null }

export function fromRows(s: SupplierRow[], r: ReqRow[], o: OrderRow[], rc: ReceiptRow[], profiles: Profile[]): Db {
  const who = (id: string | null) => profiles.find((p) => p.id === id)?.name ?? 'Unknown user';
  const supName = (id: string) => s.find((x) => x.id === id)?.name ?? '';
  return {
    seq: 0,
    suppliers: s.map((x): Supplier => ({ id: x.id, name: x.name, contact: x.contact, email: x.email, category: x.category, termsDays: x.terms_days, active: x.active })),
    requisitions: r.map((x): Requisition => ({
      id: x.id, number: `REQ-${pad(x.number)}`, requester: who(x.requester_id), supplierId: x.supplier_id, supplierName: supName(x.supplier_id), description: x.description, sku: x.sku,
      qty: x.qty, unitCost: Number(x.unit_cost), total: Number(x.total), justification: x.justification, status: x.status, createdAt: x.created_at,
      decidedBy: x.decided_by ? who(x.decided_by) : undefined, decidedAt: x.decided_at ?? undefined, decisionNote: x.decision_note ?? undefined,
    })),
    orders: o.map((x): Order => ({
      id: x.id, number: `PO-${pad(x.number)}`, requisitionId: x.requisition_id, supplierId: x.supplier_id, supplierName: supName(x.supplier_id), description: x.description, sku: x.sku,
      qty: x.qty, received: x.received, unitCost: Number(x.unit_cost), total: Number(x.total), status: x.status, issuedOn: x.issued_on, dueOn: x.due_on, paid: x.paid, paidOn: x.paid_on ?? undefined,
    })),
    receipts: rc.map((x): Receipt => {
      const ord = o.find((y) => y.id === x.order_id);
      return { id: x.id, orderId: x.order_id, orderNumber: ord ? `PO-${pad(ord.number)}` : '', sku: x.sku, qty: x.qty, receivedAt: x.received_at, by: who(x.by_id) };
    }),
  };
}

const fail = (e: { message: string } | null) => {
  if (e) throw new Error(e.message);
};

export async function fetchAll(c: Client): Promise<{ db: Db; staff: Profile[] }> {
  const get = async <T,>(q: Query): Promise<T> => {
    const { data, error } = await q;
    fail(error);
    return (data ?? []) as T;
  };
  const [s, r, o, rc, p] = await Promise.all([
    get<SupplierRow[]>(c.from('proc_suppliers').select('*').order('created_at', { ascending: true })),
    get<ReqRow[]>(c.from('proc_requisitions').select('*').order('created_at', { ascending: false })),
    get<OrderRow[]>(c.from('proc_orders').select('*').order('number', { ascending: false })),
    get<ReceiptRow[]>(c.from('proc_receipts').select('*').order('received_at', { ascending: false })),
    get<Profile[]>(c.from('profiles').select('id,name')),
  ]);
  return { db: fromRows(s, r, o, rc, p), staff: p };
}

/** Works out what changed between two copies of the data and sends only that. Throws with the database's message when it refuses. */
export async function persist(c: Client, prev: Db, next: Db): Promise<void> {
  const send = async (q: Query) => {
    const { error } = await q;
    fail(error);
  };
  const oldSup = new Map(prev.suppliers.map((x) => [x.id, x]));
  for (const x of next.suppliers) {
    const o = oldSup.get(x.id);
    const row = { name: x.name, contact: x.contact, email: x.email, category: x.category, terms_days: x.termsDays, active: x.active };
    if (!o) await send(c.from('proc_suppliers').insert({ id: x.id, ...row }));
    else if (JSON.stringify([o.name, o.contact, o.email, o.category, o.termsDays, o.active]) !== JSON.stringify([x.name, x.contact, x.email, x.category, x.termsDays, x.active])) {
      await send(c.from('proc_suppliers').update(row).eq('id', x.id));
    }
  }

  const oldReq = new Map(prev.requisitions.map((x) => [x.id, x]));
  for (const x of [...next.requisitions].reverse()) {
    const o = oldReq.get(x.id);
    if (!o) {
      await send(c.from('proc_requisitions').insert({ id: x.id, supplier_id: x.supplierId, description: x.description, sku: x.sku, qty: x.qty, unit_cost: x.unitCost, justification: x.justification }));
    } else if (o.status === 'Pending' && (x.status === 'Approved' || x.status === 'Rejected')) {
      await send(c.from('proc_requisitions').update({ status: x.status, decision_note: x.decisionNote ?? '' }).eq('id', x.id));
    } // Approved -> Ordered happens on the server when the order is created.
  }

  const oldOrd = new Map(prev.orders.map((x) => [x.id, x]));
  for (const x of [...next.orders].reverse()) {
    const o = oldOrd.get(x.id);
    if (!o) {
      await send(c.from('proc_orders').insert({ id: x.id, requisition_id: x.requisitionId }));
      continue;
    }
    const change: Record<string, unknown> = {};
    if (o.status !== 'Cancelled' && x.status === 'Cancelled') change.status = 'Cancelled';
    if (!o.paid && x.paid) change.paid = true;
    if (Object.keys(change).length) await send(c.from('proc_orders').update(change).eq('id', x.id));
  }

  const oldRc = new Set(prev.receipts.map((x) => x.id));
  for (const x of [...next.receipts].reverse()) {
    if (!oldRc.has(x.id)) await send(c.from('proc_receipts').insert({ id: x.id, order_id: x.orderId, qty: x.qty }));
  }
}
