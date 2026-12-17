import { useSyncExternalStore } from 'react';
import { getUser, publish, type ProcurementShare } from './lib/kmeSuite';
import { isOverdue, type Result } from './procurement';
import { emptyDb, sampleDb } from './seed';
import { MANAGER_LIMIT, type Actor, type Db } from './types';

const KEY = 'kme-procurement:v1';
const listeners = new Set<() => void>();
let cache: Db | null = null;

function load(): Db {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    cache = raw ? { ...emptyDb(), ...(JSON.parse(raw) as Db) } : emptyDb();
  } catch {
    cache = emptyDb();
  }
  return cache;
}

function commit(db: Db): void {
  cache = db;
  try {
    localStorage.setItem(KEY, JSON.stringify(db));
  } catch {
    /* storage full or blocked: keep working in memory */
  }
  listeners.forEach((l) => l());
  shareWithSuite(db);
}

/** Publishes orders, receipts and approvals so Inventory and BI can use them. */
export function shareWithSuite(db: Db = load()): void {
  const share: ProcurementShare = {
    orders: db.orders.map((o) => ({ id: o.id, number: o.number, supplier: o.supplierName, status: o.status, total: o.total, issuedOn: o.issuedOn, dueOn: o.dueOn, paid: o.paid })),
    receipts: db.receipts.filter((r) => r.sku).map((r) => ({ id: r.id, orderNumber: r.orderNumber, sku: r.sku, qty: r.qty, receivedAt: r.receivedAt })),
    pendingApprovals: db.requisitions.filter((r) => r.status === 'Pending').length,
  };
  publish('procurement', share, 'KME Procurement');
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === KEY) {
      cache = null;
      l();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', onStorage);
  };
};

export const useDb = (): Db => useSyncExternalStore(subscribe, load);

/** Role comes from the signed-in KME account: the owner approves anything, a manager up to the limit. */
export function actor(): Actor {
  const u = getUser();
  return { name: u?.name ?? 'Unknown user', role: u?.role === 'Owner' ? 'Owner' : 'Manager' };
}
export { MANAGER_LIMIT, isOverdue };

/** Runs a pure rule against the current data and saves the result. Returns an error message or null. */
export function run(fn: (db: Db, by: Actor) => Result): string | null {
  const r = fn(load(), actor());
  if (!r.ok) return r.error;
  commit(r.db);
  return null;
}

export const loadSample = () => commit(sampleDb('Lerato Buyer'));
export const clearAll = () => commit(emptyDb());
