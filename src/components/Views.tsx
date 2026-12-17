import { useMemo, useState, type FormEvent } from 'react';
import { Check, PackageCheck, Plus, X } from 'lucide-react';
import { read, type InventoryShare } from '../lib/kmeSuite';
import { cancelOrder, createRequisition, decideRequisition, addSupplier, updateSupplier, markPaid, raiseOrder, receiveGoods, roleCanApprove, setSupplierActive, totals, isOverdue } from '../procurement';
import { actor, clearAll, loadSample, run } from '../store';
import { liveMode } from '../lib/supabase';
import { MANAGER_LIMIT, type Db, type Order, type ReqStatus, type OrderStatus, type Supplier, type View } from '../types';
import { EmptyState, ErrorLine, Field, Modal, Pill, ghostBtn, inputCls, money, primaryBtn, when, type Tone } from './ui';

const reqTone: Record<ReqStatus, Tone> = { Pending: 'warn', Approved: 'good', Rejected: 'bad', Ordered: 'info' };
const poTone: Record<OrderStatus, Tone> = { Issued: 'info', 'Part received': 'warn', Received: 'good', Cancelled: 'muted' };
const th = 'px-3 py-2 text-left font-mono text-[11px] uppercase tracking-[0.14em] text-slate-400';
const td = 'px-3 py-3 text-sm text-slate-200 align-top';

function Stat({ label, value, sub, tone }: { label: string; value: string | number; sub?: string; tone?: 'bad' | 'warn' }) {
  return (
    <div className="surface-panel rounded-xl p-4">
      <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-slate-400">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${tone === 'bad' ? 'text-rose-300' : tone === 'warn' ? 'text-amber-300' : 'text-white'}`}>{value}</p>
      {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

export function Overview({ db, onGo }: { db: Db; onGo: (v: View) => void }) {
  const t = totals(db);
  const empty = !db.suppliers.length && !db.requisitions.length;
  if (empty)
    return (
      <EmptyState title="No procurement data yet" body="Add your first supplier to begin, or load sample data to look around.">
        <button type="button" className={primaryBtn} onClick={() => onGo('suppliers')}>Add a supplier</button>
        {!liveMode && <button type="button" className={ghostBtn} onClick={loadSample}>Load sample data</button>}
      </EmptyState>
    );
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Awaiting approval" value={t.pending} sub={`Managers approve up to ${money(MANAGER_LIMIT)}`} tone={t.pending ? 'warn' : undefined} />
        <Stat label="Open orders" value={t.openOrders} sub={`${money(t.committed)} still to receive`} />
        <Stat label="Payable to suppliers" value={money(t.payable)} sub={`${t.overdue} overdue`} tone={t.overdue ? 'bad' : undefined} />
        <Stat label="Paid to date" value={money(t.paid)} sub={`${t.suppliers} active suppliers`} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="surface-panel rounded-xl p-4">
          <h2 className="mb-2 text-sm font-semibold text-white">Needs a decision</h2>
          {db.requisitions.filter((r) => r.status === 'Pending').slice(0, 5).map((r) => (
            <div key={r.id} className="flex items-center justify-between border-t border-slate-800 py-2 text-sm first:border-t-0">
              <span className="text-slate-200">{r.number} · {r.description}</span><span className="text-slate-400">{money(r.total)}</span>
            </div>
          ))}
          {t.pending === 0 && <p className="text-sm text-slate-500">Nothing waiting.</p>}
          {t.approvedToOrder > 0 && <button type="button" onClick={() => onGo('requisitions')} className="mt-2 text-sm text-sky-300 hover:underline cursor-pointer">{t.approvedToOrder} approved, ready to order</button>}
        </section>
        <section className="surface-panel rounded-xl p-4">
          <h2 className="mb-2 text-sm font-semibold text-white">Open orders</h2>
          {db.orders.filter((o) => o.status === 'Issued' || o.status === 'Part received').slice(0, 5).map((o) => (
            <div key={o.id} className="flex items-center justify-between border-t border-slate-800 py-2 text-sm first:border-t-0">
              <span className="text-slate-200">{o.number} · {o.supplierName}</span><Pill tone={poTone[o.status]}>{o.status}</Pill>
            </div>
          ))}
          {t.openOrders === 0 && <p className="text-sm text-slate-500">No open orders.</p>}
        </section>
      </div>
      <p className="text-xs text-slate-500">Received goods with an inventory SKU are added to stock in KME Inventory, and order totals feed KME BI. {!liveMode && <button type="button" onClick={clearAll} className="underline hover:text-slate-300 cursor-pointer">Clear all data</button>}</p>
    </div>
  );
}

function RequisitionModal({ db, onClose }: { db: Db; onClose: () => void }) {
  const suppliers = db.suppliers.filter((s) => s.active);
  const stock = useMemo(() => read<InventoryShare>('inventory')?.data.items ?? [], []);
  const [f, setF] = useState({ supplierId: suppliers[0]?.id ?? '', description: '', sku: '', qty: '1', unitCost: '', justification: '' });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  const total = (Number(f.qty) || 0) * (Number(f.unitCost) || 0);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const m = run((d, by) => createRequisition(d, { ...f, qty: Number(f.qty), unitCost: Number(f.unitCost) }, by.name));
    if (m) setErr(m);
    else onClose();
  };
  return (
    <Modal title="New requisition" onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Supplier">{(id) => (
          <select id={id} className={inputCls} value={f.supplierId} onChange={(e) => set('supplierId', e.target.value)}>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>)}</Field>
        <Field label="What do you need?">{(id) => <input id={id} className={inputCls} value={f.description} onChange={(e) => set('description', e.target.value)} />}</Field>
        <Field label="Inventory item" hint={stock.length ? 'Pick one and the delivery is added to stock automatically.' : 'Open KME Inventory first to link goods to stock.'}>{(id) => (
          <select id={id} className={inputCls} value={f.sku} onChange={(e) => set('sku', e.target.value)}>
            <option value="">Not stocked (service or consumable)</option>
            {stock.map((i) => <option key={i.sku} value={i.sku}>{i.sku} · {i.name}</option>)}
          </select>)}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Quantity">{(id) => <input id={id} type="number" min={1} className={inputCls} value={f.qty} onChange={(e) => set('qty', e.target.value)} />}</Field>
          <Field label="Unit cost (R)">{(id) => <input id={id} type="number" min={0} step="0.01" className={inputCls} value={f.unitCost} onChange={(e) => set('unitCost', e.target.value)} />}</Field>
        </div>
        <Field label="Reason">{(id) => <input id={id} className={inputCls} value={f.justification} onChange={(e) => set('justification', e.target.value)} />}</Field>
        <p className="text-sm text-slate-400">Total {money(total)} · {total > MANAGER_LIMIT ? 'needs the Owner to approve' : 'a Manager or Owner can approve'}</p>
        <ErrorLine error={err} />
        <div className="flex justify-end gap-2 pt-2"><button type="button" className={ghostBtn} onClick={onClose}>Cancel</button><button type="submit" className={primaryBtn}>Submit for approval</button></div>
      </form>
    </Modal>
  );
}

export function RequisitionsView({ db }: { db: Db }) {
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const me = actor();
  const act = (fn: () => string | null) => setErr(fn());
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-slate-400">Signed in as {me.name} ({me.role}). You cannot approve your own requisition.</p>
        <button type="button" className={primaryBtn} disabled={!db.suppliers.some((s) => s.active)} title={db.suppliers.length ? undefined : 'Add a supplier first'} onClick={() => setOpen(true)}><Plus className="h-3.5 w-3.5" />New requisition</button>
      </div>
      <ErrorLine error={err} />
      {db.requisitions.length === 0 ? <EmptyState title="No requisitions" body="Raise a requisition to request goods or services. It goes to an approver, then becomes a purchase order." /> : (
        <div className="surface-panel overflow-x-auto rounded-xl">
          <table className="w-full min-w-[760px]">
            <thead><tr className="border-b border-slate-800"><th className={th}>Requisition</th><th className={th}>Supplier</th><th className={th}>Total</th><th className={th}>Status</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {db.requisitions.map((r) => (
                <tr key={r.id} className="border-b border-slate-800/60 last:border-0">
                  <td className={td}><p className="font-medium text-white">{r.number} · {r.description}</p><p className="text-xs text-slate-500">{r.qty} × {money(r.unitCost)}{r.sku ? ` · ${r.sku}` : ''} · by {r.requester}</p>{r.decisionNote && <p className="text-xs text-slate-500">“{r.decisionNote}”</p>}</td>
                  <td className={td}>{r.supplierName}</td>
                  <td className={td}>{money(r.total)}</td>
                  <td className={td}><Pill tone={reqTone[r.status]}>{r.status}</Pill>{r.decidedBy && <p className="mt-1 text-xs text-slate-500">{r.decidedBy}</p>}</td>
                  <td className={`${td} text-right`}>
                    {r.status === 'Pending' && rejecting !== r.id && (
                      <span className="inline-flex gap-1.5">
                        <button type="button" className={ghostBtn} disabled={!roleCanApprove(me, r.total)} title={roleCanApprove(me, r.total) ? undefined : 'Needs the Owner'} onClick={() => act(() => run((d, by) => decideRequisition(d, r.id, true, by, '')))}><Check className="h-3.5 w-3.5" />Approve</button>
                        <button type="button" className={ghostBtn} onClick={() => { setRejecting(r.id); setNote(''); }}><X className="h-3.5 w-3.5" />Reject</button>
                      </span>
                    )}
                    {r.status === 'Pending' && rejecting === r.id && (
                      <span className="inline-flex gap-1.5">
                        <input aria-label="Reason for rejecting" autoFocus className={`${inputCls} !w-44 !py-1`} placeholder="Reason" value={note} onChange={(e) => setNote(e.target.value)} />
                        <button type="button" className={primaryBtn} onClick={() => { const m = run((d, by) => decideRequisition(d, r.id, false, by, note)); setErr(m); if (!m) setRejecting(null); }}>Reject</button>
                      </span>
                    )}
                    {r.status === 'Approved' && <button type="button" className={primaryBtn} onClick={() => act(() => run((d) => raiseOrder(d, r.id)))}>Raise order</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <RequisitionModal db={db} onClose={() => setOpen(false)} />}
    </div>
  );
}

function ReceiveModal({ order, onClose }: { order: Order; onClose: () => void }) {
  const left = order.qty - order.received;
  const [qty, setQty] = useState(String(left));
  const [err, setErr] = useState<string | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const m = run((d, by) => receiveGoods(d, order.id, Number(qty), by.name));
    if (m) setErr(m);
    else onClose();
  };
  return (
    <Modal title={`Receive goods · ${order.number}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <p className="text-sm text-slate-400">{order.description} from {order.supplierName}. {left} of {order.qty} still to receive.{order.sku ? ` The delivery is added to stock for ${order.sku} in KME Inventory.` : ''}</p>
        <Field label="Quantity received">{(id) => <input id={id} type="number" min={1} max={left} className={inputCls} value={qty} onChange={(e) => setQty(e.target.value)} />}</Field>
        <ErrorLine error={err} />
        <div className="flex justify-end gap-2 pt-2"><button type="button" className={ghostBtn} onClick={onClose}>Cancel</button><button type="submit" className={primaryBtn}>Confirm receipt</button></div>
      </form>
    </Modal>
  );
}

export function OrdersView({ db }: { db: Db }) {
  const [receiving, setReceiving] = useState<Order | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <ErrorLine error={err} />
      {db.orders.length === 0 ? <EmptyState title="No purchase orders" body="Approve a requisition, then raise an order from it." /> : (
        <div className="surface-panel overflow-x-auto rounded-xl">
          <table className="w-full min-w-[820px]">
            <thead><tr className="border-b border-slate-800"><th className={th}>Order</th><th className={th}>Supplier</th><th className={th}>Received</th><th className={th}>Total</th><th className={th}>Due</th><th className={th}>Status</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {db.orders.map((o) => (
                <tr key={o.id} className="border-b border-slate-800/60 last:border-0">
                  <td className={td}><p className="font-medium text-white">{o.number}</p><p className="text-xs text-slate-500">{o.description}{o.sku ? ` · ${o.sku}` : ''}</p></td>
                  <td className={td}>{o.supplierName}</td>
                  <td className={td}>{o.received} / {o.qty}</td>
                  <td className={td}>{money(o.total)}</td>
                  <td className={td}><span className={isOverdue(o) ? 'text-rose-300' : ''}>{o.dueOn}</span></td>
                  <td className={td}><Pill tone={poTone[o.status]}>{o.status}</Pill>{o.paid && <span className="ml-1.5"><Pill tone="good">Paid</Pill></span>}</td>
                  <td className={`${td} text-right`}>
                    <span className="inline-flex gap-1.5">
                      {(o.status === 'Issued' || o.status === 'Part received') && <button type="button" className={primaryBtn} onClick={() => setReceiving(o)}><PackageCheck className="h-3.5 w-3.5" />Receive</button>}
                      {o.status === 'Issued' && <button type="button" className={ghostBtn} onClick={() => setErr(run((d) => cancelOrder(d, o.id)))}>Cancel</button>}
                      {o.status === 'Received' && !o.paid && <button type="button" className={primaryBtn} onClick={() => setErr(run((d) => markPaid(d, o.id)))}>Mark paid</button>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {db.receipts.length > 0 && (
        <section className="surface-panel rounded-xl p-4">
          <h2 className="mb-2 text-sm font-semibold text-white">Goods received</h2>
          {db.receipts.slice(0, 8).map((r) => (
            <p key={r.id} className="border-t border-slate-800 py-1.5 text-sm text-slate-300 first:border-t-0">{r.orderNumber}: {r.qty} units{r.sku ? ` of ${r.sku}` : ''} <span className="text-slate-500">· {when(r.receivedAt)} · {r.by}</span></p>
          ))}
        </section>
      )}
      {receiving && <ReceiveModal order={receiving} onClose={() => setReceiving(null)} />}
    </div>
  );
}

function SupplierModal({ db, supplier, onClose }: { db: Db; supplier?: Supplier; onClose: () => void }) {
  void db;
  const [f, setF] = useState({ name: supplier?.name ?? '', contact: supplier?.contact ?? '', email: supplier?.email ?? '', category: supplier?.category ?? '', termsDays: String(supplier?.termsDays ?? 30) });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f, v: string) => setF((p) => ({ ...p, [k]: v }));
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const input = { ...f, termsDays: Number(f.termsDays) };
    const m = run((d) => (supplier ? updateSupplier(d, supplier.id, input) : addSupplier(d, input)));
    if (m) setErr(m);
    else onClose();
  };
  return (
    <Modal title={supplier ? 'Edit supplier' : 'Add supplier'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Name">{(id) => <input id={id} className={inputCls} value={f.name} onChange={(e) => set('name', e.target.value)} />}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Contact person">{(id) => <input id={id} className={inputCls} value={f.contact} onChange={(e) => set('contact', e.target.value)} />}</Field>
          <Field label="Category">{(id) => <input id={id} className={inputCls} value={f.category} onChange={(e) => set('category', e.target.value)} />}</Field>
        </div>
        <Field label="Email">{(id) => <input id={id} type="email" className={inputCls} value={f.email} onChange={(e) => set('email', e.target.value)} />}</Field>
        <Field label="Payment terms (days)">{(id) => <input id={id} type="number" min={0} max={365} className={inputCls} value={f.termsDays} onChange={(e) => set('termsDays', e.target.value)} />}</Field>
        <ErrorLine error={err} />
        <div className="flex justify-end gap-2 pt-2"><button type="button" className={ghostBtn} onClick={onClose}>Cancel</button><button type="submit" className={primaryBtn}>Save supplier</button></div>
      </form>
    </Modal>
  );
}

export function SuppliersView({ db }: { db: Db }) {
  const [modal, setModal] = useState<{ supplier?: Supplier } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><button type="button" className={primaryBtn} onClick={() => setModal({})}><Plus className="h-3.5 w-3.5" />Add supplier</button></div>
      <ErrorLine error={err} />
      {db.suppliers.length === 0 ? <EmptyState title="No suppliers" body="Add the businesses you buy from, with their payment terms." /> : (
        <div className="surface-panel overflow-x-auto rounded-xl">
          <table className="w-full min-w-[680px]">
            <thead><tr className="border-b border-slate-800"><th className={th}>Supplier</th><th className={th}>Category</th><th className={th}>Terms</th><th className={th}>Status</th><th className={th}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {db.suppliers.map((s) => (
                <tr key={s.id} className="border-b border-slate-800/60 last:border-0">
                  <td className={td}><p className="font-medium text-white">{s.name}</p><p className="text-xs text-slate-500">{s.contact}{s.email ? ` · ${s.email}` : ''}</p></td>
                  <td className={td}>{s.category}</td><td className={td}>{s.termsDays} days</td>
                  <td className={td}><Pill tone={s.active ? 'good' : 'muted'}>{s.active ? 'Active' : 'Inactive'}</Pill></td>
                  <td className={`${td} text-right`}><span className="inline-flex gap-1.5">
                    <button type="button" className={ghostBtn} onClick={() => setModal({ supplier: s })}>Edit</button>
                    <button type="button" className={ghostBtn} onClick={() => setErr(run((d) => setSupplierActive(d, s.id, !s.active)))}>{s.active ? 'Deactivate' : 'Activate'}</button>
                  </span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {modal && <SupplierModal db={db} supplier={modal.supplier} onClose={() => setModal(null)} />}
    </div>
  );
}
