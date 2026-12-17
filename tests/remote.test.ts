import { describe, expect, it } from 'vitest';
import { addSupplier, createRequisition, decideRequisition, raiseOrder, receiveGoods, markPaid, cancelOrder, type Result } from '../src/procurement';
import { fromRows, persist, type Client, type Query } from '../src/remote';
import { emptyDb } from '../src/seed';
import type { Actor, Db } from '../src/types';

type Call = { table: string; op: string; arg?: Record<string, unknown>; eq?: string };
function fake(calls: Call[], failure?: string): Client {
  return {
    from(table: string) {
      let call: Call = { table, op: 'select' };
      const q = {} as Record<string, unknown>;
      const self = q as unknown as Query;
      q.insert = (arg: Record<string, unknown>) => ((call = { table, op: 'insert', arg }), self);
      q.update = (arg: Record<string, unknown>) => ((call = { table, op: 'update', arg }), self);
      q.eq = (_c: string, v: string) => ((call.eq = v), self);
      q.then = (res: (v: unknown) => unknown) => {
        calls.push(call);
        return Promise.resolve(res({ data: null, error: failure ? { message: failure } : null }));
      };
      return self;
    },
  };
}
const ok = (r: Result): Db => {
  if (!r.ok) throw new Error(r.error);
  return r.db;
};
const owner: Actor = { name: 'Naledi Owner', role: 'Owner' };
const sup = { name: 'Dell', contact: 'T', email: 'a@dell.co.za', category: 'IT', termsDays: 30 };
const names = (calls: Call[]) => calls.map((c) => `${c.table}:${c.op}`);

describe('procurement remote persist', () => {
  it('sends a new supplier and requisition without server-owned fields', async () => {
    const a = emptyDb();
    const b = ok(addSupplier(a, sup));
    const c1: Call[] = [];
    await persist(fake(c1), a, b);
    expect(names(c1)).toEqual(['proc_suppliers:insert']);
    const c = ok(createRequisition(b, { supplierId: b.suppliers[0].id, description: 'Laptops', sku: 'L', qty: 2, unitCost: 100, justification: 'Need' }, 'Buyer'));
    const c2: Call[] = [];
    await persist(fake(c2), b, c);
    expect(names(c2)).toEqual(['proc_requisitions:insert']);
    expect(Object.keys(c2[0].arg!).sort()).toEqual(['description', 'id', 'justification', 'qty', 'sku', 'supplier_id', 'unit_cost']);
  });

  it('walks a requisition through decision, order, receipt and payment', async () => {
    const s = ok(addSupplier(emptyDb(), sup));
    const r0 = ok(createRequisition(s, { supplierId: s.suppliers[0].id, description: 'Laptops', sku: 'L', qty: 2, unitCost: 100, justification: 'Need' }, 'Buyer'));
    const rid = r0.requisitions[0].id;
    const r1 = ok(decideRequisition(r0, rid, true, owner, 'ok'));
    let calls: Call[] = [];
    await persist(fake(calls), r0, r1);
    expect(calls[0]).toMatchObject({ table: 'proc_requisitions', op: 'update', arg: { status: 'Approved' }, eq: rid });

    const r2 = ok(raiseOrder(r1, rid));
    calls = [];
    await persist(fake(calls), r1, r2);
    expect(names(calls)).toEqual(['proc_orders:insert']); // the requisition becomes Ordered on the server
    expect(Object.keys(calls[0].arg!).sort()).toEqual(['id', 'requisition_id']);

    const oid = r2.orders[0].id;
    const r3 = ok(receiveGoods(r2, oid, 2, 'Buyer'));
    calls = [];
    await persist(fake(calls), r2, r3);
    expect(names(calls)).toEqual(['proc_receipts:insert']);
    expect(calls[0].arg).toMatchObject({ order_id: oid, qty: 2 });

    const r4 = ok(markPaid(r3, oid));
    calls = [];
    await persist(fake(calls), r3, r4);
    expect(calls[0]).toMatchObject({ table: 'proc_orders', op: 'update', arg: { paid: true } });
  });

  it('sends a cancellation and surfaces the database message', async () => {
    const s = ok(addSupplier(emptyDb(), sup));
    const r0 = ok(createRequisition(s, { supplierId: s.suppliers[0].id, description: 'x', sku: '', qty: 1, unitCost: 5, justification: 'n' }, 'Buyer'));
    const r1 = ok(decideRequisition(r0, r0.requisitions[0].id, true, owner, ''));
    const r2 = ok(raiseOrder(r1, r0.requisitions[0].id));
    const r3 = ok(cancelOrder(r2, r2.orders[0].id));
    const calls: Call[] = [];
    await persist(fake(calls), r2, r3);
    expect(calls[0].arg).toEqual({ status: 'Cancelled' });
    await expect(persist(fake([], 'Requisitions above R10,000 need the Owner to approve.'), r2, r3)).rejects.toThrow('need the Owner');
  });
});

describe('fromRows', () => {
  it('maps rows to the app model', () => {
    const db = fromRows(
      [{ id: 's', name: 'Dell', contact: '', email: '', category: 'IT', terms_days: 30, active: true }],
      [{ id: 'r', number: 3, requester_id: 'u', supplier_id: 's', description: 'L', sku: '', qty: 2, unit_cost: '100.00', total: '200.00', justification: 'j', status: 'Approved', created_at: 'a', decided_by: 'u', decided_at: 'b', decision_note: null }],
      [{ id: 'o', number: 9, requisition_id: 'r', supplier_id: 's', description: 'L', sku: '', qty: 2, received: 1, unit_cost: '100.00', total: '200.00', status: 'Part received', issued_on: '2026-01-01', due_on: '2026-01-31', paid: false, paid_on: null }],
      [{ id: 'c', order_id: 'o', sku: '', qty: 1, received_at: 'a', by_id: 'u' }],
      [{ id: 'u', name: 'Naledi Owner' }],
    );
    expect(db.requisitions[0]).toMatchObject({ number: 'REQ-0003', total: 200, requester: 'Naledi Owner', supplierName: 'Dell' });
    expect(db.orders[0]).toMatchObject({ number: 'PO-0009', unitCost: 100 });
    expect(db.receipts[0]).toMatchObject({ orderNumber: 'PO-0009', by: 'Naledi Owner' });
  });
});
