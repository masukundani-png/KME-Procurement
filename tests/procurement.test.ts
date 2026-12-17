import { describe, expect, it } from 'vitest';
import { addSupplier, cancelOrder, createRequisition, decideRequisition, markPaid, raiseOrder, receiveGoods, setSupplierActive, totals, updateSupplier, type Result } from '../src/procurement';
import { emptyDb } from '../src/seed';
import type { Actor, Db } from '../src/types';

const owner: Actor = { name: 'Naledi Owner', role: 'Owner' };
const manager: Actor = { name: 'Sipho Manager', role: 'Manager' };
const ok = (r: Result): Db => {
  if (!r.ok) throw new Error(r.error);
  return r.db;
};
const sup = { name: 'Dell', contact: 'T', email: 'a@dell.co.za', category: 'IT', termsDays: 30 };
const base = () => ok(addSupplier(emptyDb(), sup));
const reqIn = (qty = 2, unitCost = 100) => ({ supplierId: base().suppliers[0].id, description: 'Laptops', sku: 'LAP-1', qty, unitCost, justification: 'Need' });
function withReq(qty = 2, unitCost = 100) {
  const db = base();
  return ok(createRequisition(db, { ...reqIn(qty, unitCost), supplierId: db.suppliers[0].id }, 'Buyer'));
}

describe('suppliers', () => {
  it('rejects duplicates, bad email and bad terms', () => {
    const db = base();
    expect(addSupplier(db, sup)).toMatchObject({ ok: false });
    expect(addSupplier(db, { ...sup, name: 'X', email: 'nope' })).toMatchObject({ ok: false });
    expect(addSupplier(db, { ...sup, name: 'Y', termsDays: -1 })).toMatchObject({ ok: false });
  });
  it('updates', () => {
    const db = base();
    expect(ok(updateSupplier(db, db.suppliers[0].id, { ...sup, name: 'Dell SA' })).suppliers[0].name).toBe('Dell SA');
  });
  it('cannot deactivate with open orders', () => {
    let db = withReq();
    db = ok(decideRequisition(db, db.requisitions[0].id, true, manager, ''));
    db = ok(raiseOrder(db, db.requisitions[0].id));
    expect(setSupplierActive(db, db.suppliers[0].id, false)).toMatchObject({ ok: false });
  });
});

describe('requisitions and approval', () => {
  it('validates input', () => {
    const db = base();
    expect(createRequisition(db, { ...reqIn(), supplierId: 'nope' }, 'B')).toMatchObject({ ok: false });
    expect(createRequisition(db, { ...reqIn(0), supplierId: db.suppliers[0].id }, 'B')).toMatchObject({ ok: false });
    expect(createRequisition(db, { ...reqIn(1, 0), supplierId: db.suppliers[0].id }, 'B')).toMatchObject({ ok: false });
  });
  it('computes total', () => expect(withReq(3, 50.5).requisitions[0].total).toBe(151.5));
  it('blocks self-approval', () => {
    const db = withReq();
    expect(decideRequisition(db, db.requisitions[0].id, true, { name: 'Buyer', role: 'Owner' }, '')).toMatchObject({ ok: false });
  });
  it('manager limited, owner not', () => {
    const db = withReq(1, 25_000);
    expect(decideRequisition(db, db.requisitions[0].id, true, manager, '')).toMatchObject({ ok: false });
    expect(ok(decideRequisition(db, db.requisitions[0].id, true, owner, '')).requisitions[0].status).toBe('Approved');
  });
  it('manager may approve exactly the limit', () => {
    const db = withReq(1, 10_000);
    expect(ok(decideRequisition(db, db.requisitions[0].id, true, manager, '')).requisitions[0].status).toBe('Approved');
  });
  it('rejection needs a reason and decides once', () => {
    let db = withReq();
    const id = db.requisitions[0].id;
    expect(decideRequisition(db, id, false, manager, ' ')).toMatchObject({ ok: false });
    db = ok(decideRequisition(db, id, false, manager, 'Too dear'));
    expect(db.requisitions[0].status).toBe('Rejected');
    expect(decideRequisition(db, id, true, owner, '')).toMatchObject({ ok: false });
  });
});

describe('orders', () => {
  const approved = () => {
    const db = withReq(10, 100);
    return ok(decideRequisition(db, db.requisitions[0].id, true, manager, ''));
  };
  it('only approved requisitions become orders, once', () => {
    const pending = withReq();
    expect(raiseOrder(pending, pending.requisitions[0].id)).toMatchObject({ ok: false });
    const db = ok(raiseOrder(approved(), 'REQ-2'));
    expect(db.orders[0]).toMatchObject({ status: 'Issued', total: 1000, paid: false });
    expect(db.requisitions[0].status).toBe('Ordered');
    expect(raiseOrder(db, 'REQ-2')).toMatchObject({ ok: false });
  });
  it('due date follows supplier terms', () => {
    const o = ok(raiseOrder(approved(), 'REQ-2')).orders[0];
    expect((Date.parse(o.dueOn) - Date.parse(o.issuedOn)) / 86_400_000).toBe(30);
  });
  it('receives in parts, never over', () => {
    let db = ok(raiseOrder(approved(), 'REQ-2'));
    const id = db.orders[0].id;
    db = ok(receiveGoods(db, id, 4, 'x'));
    expect(db.orders[0].status).toBe('Part received');
    expect(receiveGoods(db, id, 7, 'x')).toMatchObject({ ok: false });
    expect(receiveGoods(db, id, 1.5, 'x')).toMatchObject({ ok: false });
    db = ok(receiveGoods(db, id, 6, 'x'));
    expect(db.orders[0].status).toBe('Received');
    expect(db.receipts).toHaveLength(2);
    expect(receiveGoods(db, id, 1, 'x')).toMatchObject({ ok: false });
  });
  it('cancel only before receiving', () => {
    let db = ok(raiseOrder(approved(), 'REQ-2'));
    const id = db.orders[0].id;
    const part = ok(receiveGoods(db, id, 1, 'x'));
    expect(cancelOrder(part, id)).toMatchObject({ ok: false });
    db = ok(cancelOrder(db, id));
    expect(db.orders[0].status).toBe('Cancelled');
    expect(receiveGoods(db, id, 1, 'x')).toMatchObject({ ok: false });
  });
  it('pay only when fully received, once', () => {
    let db = ok(raiseOrder(approved(), 'REQ-2'));
    const id = db.orders[0].id;
    expect(markPaid(db, id)).toMatchObject({ ok: false });
    db = ok(receiveGoods(db, id, 10, 'x'));
    db = ok(markPaid(db, id));
    expect(db.orders[0].paid).toBe(true);
    expect(markPaid(db, id)).toMatchObject({ ok: false });
  });
  it('totals', () => {
    let db = ok(raiseOrder(approved(), 'REQ-2'));
    db = ok(receiveGoods(db, db.orders[0].id, 4, 'x'));
    expect(totals(db)).toMatchObject({ openOrders: 1, committed: 600, payable: 400, paid: 0, overdue: 0 });
  });
});
