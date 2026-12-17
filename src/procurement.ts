import { makeId } from './ids';
import { MANAGER_LIMIT, type Actor, type Db, type Order, type Receipt, type Requisition, type Supplier } from './types';

/** Pure procurement rules. Every function returns a new Db or an error message; nothing here touches storage. */
export type Result = { ok: true; db: Db } | { ok: false; error: string };
const fail = (error: string): Result => ({ ok: false, error });
const isPositiveInt = (n: number) => Number.isInteger(n) && n > 0;
const today = () => new Date().toISOString().slice(0, 10);
const nowIso = () => new Date().toISOString();
const addDays = (date: string, days: number) => new Date(new Date(date).getTime() + days * 86_400_000).toISOString().slice(0, 10);
const pad = (n: number) => String(n).padStart(4, '0');

export const roleCanApprove = (a: Actor, total: number) => a.role === 'Owner' || total <= MANAGER_LIMIT;

// ---- Suppliers ----
export type SupplierInput = Omit<Supplier, 'id' | 'active'>;
export function validateSupplier(db: Db, i: SupplierInput, editingId?: string): string | null {
  if (!i.name.trim()) return 'Supplier name is required.';
  if (db.suppliers.some((s) => s.id !== editingId && s.name.trim().toLowerCase() === i.name.trim().toLowerCase())) return 'A supplier with that name already exists.';
  if (i.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(i.email.trim())) return 'That email address does not look right.';
  if (!Number.isInteger(i.termsDays) || i.termsDays < 0 || i.termsDays > 365) return 'Payment terms must be a whole number of days from 0 to 365.';
  return null;
}
export function addSupplier(db: Db, i: SupplierInput): Result {
  const err = validateSupplier(db, i);
  if (err) return fail(err);
  const seq = db.seq + 1;
  return { ok: true, db: { ...db, seq, suppliers: [...db.suppliers, { ...i, name: i.name.trim(), category: i.category.trim() || 'General', id: makeId('SUP', seq), active: true }] } };
}
export function updateSupplier(db: Db, id: string, i: SupplierInput): Result {
  if (!db.suppliers.some((s) => s.id === id)) return fail('Supplier not found.');
  const err = validateSupplier(db, i, id);
  if (err) return fail(err);
  return { ok: true, db: { ...db, suppliers: db.suppliers.map((s) => (s.id === id ? { ...s, ...i, name: i.name.trim(), category: i.category.trim() || 'General' } : s)) } };
}
export function setSupplierActive(db: Db, id: string, active: boolean): Result {
  if (!active && db.orders.some((o) => o.supplierId === id && (o.status === 'Issued' || o.status === 'Part received')))
    return fail('This supplier has open purchase orders. Receive or cancel them first.');
  return { ok: true, db: { ...db, suppliers: db.suppliers.map((s) => (s.id === id ? { ...s, active } : s)) } };
}

// ---- Requisitions ----
export interface RequisitionInput {
  supplierId: string;
  description: string;
  sku: string;
  qty: number;
  unitCost: number;
  justification: string;
}
export function createRequisition(db: Db, i: RequisitionInput, requester: string): Result {
  const sup = db.suppliers.find((s) => s.id === i.supplierId);
  if (!sup) return fail('Choose a supplier.');
  if (!sup.active) return fail('That supplier is inactive.');
  if (!i.description.trim()) return fail('Describe what you need.');
  if (!isPositiveInt(i.qty)) return fail('Quantity must be a whole number above zero.');
  if (!(Number.isFinite(i.unitCost) && i.unitCost > 0)) return fail('Unit cost must be above zero.');
  if (!i.justification.trim()) return fail('Give a short reason so the approver can decide.');
  const seq = db.seq + 1;
  const r: Requisition = {
    id: makeId('REQ', seq), number: `REQ-${pad(seq)}`, requester, supplierId: sup.id, supplierName: sup.name, description: i.description.trim(), sku: i.sku.trim(),
    qty: i.qty, unitCost: i.unitCost, total: Math.round(i.qty * i.unitCost * 100) / 100, justification: i.justification.trim(), status: 'Pending', createdAt: nowIso(),
  };
  return { ok: true, db: { ...db, seq, requisitions: [r, ...db.requisitions] } };
}

export function decideRequisition(db: Db, id: string, approve: boolean, by: Actor, note: string): Result {
  const r = db.requisitions.find((x) => x.id === id);
  if (!r) return fail('Requisition not found.');
  if (r.status !== 'Pending') return fail('This requisition has already been decided.');
  if (r.requester === by.name) return fail('You cannot decide your own requisition. Another approver must.');
  if (approve && !roleCanApprove(by, r.total)) return fail(`Requisitions above R${MANAGER_LIMIT.toLocaleString('en-ZA')} need the Owner to approve.`);
  if (!approve && !note.trim()) return fail('Give a reason for rejecting.');
  const next: Requisition = { ...r, status: approve ? 'Approved' : 'Rejected', decidedBy: by.name, decidedAt: nowIso(), decisionNote: note.trim() };
  return { ok: true, db: { ...db, requisitions: db.requisitions.map((x) => (x.id === id ? next : x)) } };
}

// ---- Purchase orders ----
export function raiseOrder(db: Db, requisitionId: string): Result {
  const r = db.requisitions.find((x) => x.id === requisitionId);
  if (!r) return fail('Requisition not found.');
  if (r.status !== 'Approved') return fail('Only an approved requisition can become a purchase order.');
  const sup = db.suppliers.find((s) => s.id === r.supplierId);
  if (!sup) return fail('Supplier not found.');
  if (!sup.active) return fail('That supplier is inactive.');
  const seq = db.seq + 1;
  const issuedOn = today();
  const o: Order = {
    id: makeId('PO', seq), number: `PO-${pad(seq)}`, requisitionId: r.id, supplierId: sup.id, supplierName: sup.name, description: r.description, sku: r.sku,
    qty: r.qty, received: 0, unitCost: r.unitCost, total: r.total, status: 'Issued', issuedOn, dueOn: addDays(issuedOn, sup.termsDays), paid: false,
  };
  return { ok: true, db: { ...db, seq, orders: [o, ...db.orders], requisitions: db.requisitions.map((x) => (x.id === r.id ? { ...x, status: 'Ordered' } : x)) } };
}

export function receiveGoods(db: Db, orderId: string, qty: number, by: string): Result {
  const o = db.orders.find((x) => x.id === orderId);
  if (!o) return fail('Order not found.');
  if (o.status !== 'Issued' && o.status !== 'Part received') return fail('Only an open order can receive goods.');
  if (!isPositiveInt(qty)) return fail('Quantity must be a whole number above zero.');
  const outstanding = o.qty - o.received;
  if (qty > outstanding) return fail(`Only ${outstanding} still to receive on ${o.number}.`);
  const received = o.received + qty;
  const seq = db.seq + 1;
  const receipt: Receipt = { id: makeId('RCT', seq), orderId: o.id, orderNumber: o.number, sku: o.sku, qty, receivedAt: nowIso(), by };
  return {
    ok: true,
    db: { ...db, seq, receipts: [receipt, ...db.receipts], orders: db.orders.map((x) => (x.id === o.id ? { ...x, received, status: received === x.qty ? 'Received' : 'Part received' } : x)) },
  };
}

export function cancelOrder(db: Db, orderId: string): Result {
  const o = db.orders.find((x) => x.id === orderId);
  if (!o) return fail('Order not found.');
  if (o.status !== 'Issued') return fail('Only an order with nothing received can be cancelled.');
  return { ok: true, db: { ...db, orders: db.orders.map((x) => (x.id === orderId ? { ...x, status: 'Cancelled' } : x)) } };
}

export function markPaid(db: Db, orderId: string): Result {
  const o = db.orders.find((x) => x.id === orderId);
  if (!o) return fail('Order not found.');
  if (o.status !== 'Received') return fail('Pay only after all goods are received.');
  if (o.paid) return fail('This order is already paid.');
  return { ok: true, db: { ...db, orders: db.orders.map((x) => (x.id === orderId ? { ...x, paid: true, paidOn: today() } : x)) } };
}

// ---- Totals ----
export const isOverdue = (o: Order, on = today()) => o.status !== 'Cancelled' && !o.paid && o.received > 0 && o.dueOn < on;

export function totals(db: Db) {
  const open = db.orders.filter((o) => o.status === 'Issued' || o.status === 'Part received');
  const committed = open.reduce((s, o) => s + (o.qty - o.received) * o.unitCost, 0);
  const payable = db.orders.filter((o) => !o.paid && o.status !== 'Cancelled').reduce((s, o) => s + o.received * o.unitCost, 0);
  const paid = db.orders.filter((o) => o.paid).reduce((s, o) => s + o.total, 0);
  return {
    pending: db.requisitions.filter((r) => r.status === 'Pending').length,
    approvedToOrder: db.requisitions.filter((r) => r.status === 'Approved').length,
    openOrders: open.length,
    committed,
    payable,
    paid,
    overdue: db.orders.filter((o) => isOverdue(o)).length,
    suppliers: db.suppliers.filter((s) => s.active).length,
  };
}
