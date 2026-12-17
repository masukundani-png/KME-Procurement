export type Role = 'Owner' | 'Manager';
/** A Manager can approve up to this amount; larger requisitions need the Owner. */
export const MANAGER_LIMIT = 10_000;

export interface Supplier {
  id: string;
  name: string;
  contact: string;
  email: string;
  category: string;
  /** Payment terms in days. */
  termsDays: number;
  active: boolean;
}

export type ReqStatus = 'Pending' | 'Approved' | 'Rejected' | 'Ordered';
export interface Requisition {
  id: string;
  number: string;
  requester: string;
  supplierId: string;
  supplierName: string;
  description: string;
  /** Inventory SKU, when the goods are stocked in KME Inventory. */
  sku: string;
  qty: number;
  unitCost: number;
  total: number;
  justification: string;
  status: ReqStatus;
  createdAt: string;
  decidedBy?: string;
  decidedAt?: string;
  decisionNote?: string;
}

export type OrderStatus = 'Issued' | 'Part received' | 'Received' | 'Cancelled';
export interface Order {
  id: string;
  number: string;
  requisitionId: string;
  supplierId: string;
  supplierName: string;
  description: string;
  sku: string;
  qty: number;
  received: number;
  unitCost: number;
  total: number;
  status: OrderStatus;
  issuedOn: string;
  dueOn: string;
  paid: boolean;
  paidOn?: string;
}

export interface Receipt {
  id: string;
  orderId: string;
  orderNumber: string;
  sku: string;
  qty: number;
  receivedAt: string;
  by: string;
}

export interface Db {
  suppliers: Supplier[];
  requisitions: Requisition[];
  orders: Order[];
  receipts: Receipt[];
  seq: number;
}

export interface Actor {
  name: string;
  role: Role;
}
export type View = 'overview' | 'requisitions' | 'orders' | 'suppliers';
