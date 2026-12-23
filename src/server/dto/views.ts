/**
 * Role-based views. Staff get an explicit allow-list of fields, so cost, profit share,
 * exchange rate and profit can never leak through a new column by accident.
 */
import type { Role } from '../auth/session';
import { stageLabel } from '../domain/stages';

export interface OrderRow {
  id: number;
  orderNo: string;
  customerId: number;
  customerName: string;
  passportLast4: string | null;
  productId: number | null;
  productName: string | null;
  staffUserId: number | null;
  staffName: string | null;
  agentName: string | null;
  supplierName: string | null;
  currency: 'RM' | 'RMB';
  sellPrice: string;
  extraFee: string;
  cost: string;
  profitShare: string;
  stage: number;
  orderDate: string;
  followUpDate: string | null;
  balanceDueDate: string | null;
  submitBy: string | null;
  applicationNo: string | null;
  expectedDeliveryDate: string | null;
  deliveredAt: string | null;
  paymentConfirmedAt: string | null;
  paymentRef: string | null;
  notes: string | null;
  cancelled: boolean;
  source: 'app' | 'import';
  total: string;
  received: string;
  balance: string;
  paid: boolean;
  /** total − cost − profit share, in the order's own currency */
  profit: string;
}

export function orderView(o: OrderRow, role: Role) {
  const base = {
    id: o.id,
    orderNo: o.orderNo,
    customer: { id: o.customerId, name: o.customerName, passportLast4: o.passportLast4 },
    product: o.productId ? { id: o.productId, name: o.productName } : null,
    staffUserId: o.staffUserId,
    staffName: o.staffName,
    agentName: o.agentName,
    supplierName: o.supplierName,
    currency: o.currency,
    sellPrice: o.sellPrice,
    extraFee: o.extraFee,
    total: o.total,
    received: o.received,
    balance: o.balance,
    paid: o.paid,
    stage: o.stage,
    stageLabel: stageLabel(o.stage),
    orderDate: o.orderDate,
    followUpDate: o.followUpDate,
    balanceDueDate: o.balanceDueDate,
    submitBy: o.submitBy,
    applicationNo: o.applicationNo,
    expectedDeliveryDate: o.expectedDeliveryDate,
    deliveredAt: o.deliveredAt,
    paymentConfirmedAt: o.paymentConfirmedAt,
    paymentRef: o.paymentRef,
    notes: o.notes,
    cancelled: o.cancelled,
    source: o.source,
  };
  if (role === 'boss' || role === 'finance') {
    return { ...base, cost: o.cost, profitShare: o.profitShare, profit: o.profit };
  }
  return base;
}

export interface ProductRow {
  id: number;
  name: string;
  code: string | null;
  category: string | null;
  currency: 'RM' | 'RMB';
  approvedPrice: string | null;
  referencePrice: string | null;
  referenceCost: string | null;
  status: 'active' | 'compliance_review' | 'not_offered';
  documentsTemplate: string[];
  processingTime: string | null;
  conditions: string | null;
  notes: string | null;
}

export function productView(p: ProductRow, role: Role) {
  const base = {
    id: p.id,
    name: p.name,
    code: p.code,
    category: p.category,
    currency: p.currency,
    approvedPrice: p.approvedPrice,
    referencePrice: p.referencePrice,
    status: p.status,
    documentsTemplate: p.documentsTemplate,
    processingTime: p.processingTime,
    conditions: p.conditions,
  };
  if (role === 'boss' || role === 'finance') return { ...base, referenceCost: p.referenceCost, notes: p.notes };
  return base;
}

/** Keys that must never appear in any staff response (used by tests). */
export const STAFF_FORBIDDEN_KEYS = ['cost', 'profitShare', 'profit_share', 'profit', 'referenceCost', 'reference_cost', 'margin'];
