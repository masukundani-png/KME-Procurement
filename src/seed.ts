import type { Db } from './types';

export const emptyDb = (): Db => ({ suppliers: [], requisitions: [], orders: [], receipts: [], seq: 0 });

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString();

/** A small, realistic sample so the app can be explored straight away. */
export function sampleDb(requester: string): Db {
  const sup = (n: number, name: string, contact: string, category: string, termsDays: number) => ({
    id: `SUP-${n}`, name, contact, email: `accounts@${name.toLowerCase().replace(/[^a-z]+/g, '')}.co.za`, category, termsDays, active: true,
  });
  const suppliers = [
    sup(1, 'Dell South Africa', 'Thandi Mokoena', 'IT hardware', 30),
    sup(2, 'Office Hub', 'Pieter van Wyk', 'Stationery', 14),
    sup(3, 'CloudNet Telecoms', 'Aisha Patel', 'Connectivity', 30),
  ];
  const req = (n: number, s: (typeof suppliers)[number], description: string, sku: string, qty: number, unitCost: number, status: 'Pending' | 'Approved' | 'Ordered', ago: number) => ({
    id: `REQ-${n}`, number: `REQ-${String(n).padStart(4, '0')}`, requester, supplierId: s.id, supplierName: s.name, description, sku, qty, unitCost,
    total: qty * unitCost, justification: 'Replacement stock for the coming quarter', status, createdAt: day(-ago),
    ...(status !== 'Pending' ? { decidedBy: 'Naledi Owner', decidedAt: day(-ago + 1), decisionNote: '' } : {}),
  });
  const requisitions = [
    req(4, suppliers[0], 'Latitude 5450 laptops', 'LAP-001', 5, 18500, 'Pending', 1),
    req(5, suppliers[1], 'A4 paper, 5 ream boxes', '', 20, 320, 'Approved', 3),
    req(6, suppliers[2], 'Fibre uplink upgrade', '', 1, 4200, 'Ordered', 20),
  ];
  const issued = day(-20).slice(0, 10);
  const orders = [
    { id: 'PO-7', number: 'PO-0007', requisitionId: 'REQ-6', supplierId: 'SUP-3', supplierName: 'CloudNet Telecoms', description: 'Fibre uplink upgrade', sku: '', qty: 1, received: 1, unitCost: 4200, total: 4200, status: 'Received' as const, issuedOn: issued, dueOn: day(10).slice(0, 10), paid: false },
  ];
  return { suppliers, requisitions, orders, receipts: [], seq: 8 };
}
