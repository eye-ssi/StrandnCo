import { getProducts } from './productService';
import { logActivity } from './activityService';
import { deductStockFIFO, ensureBatchesForProduct, processSaleFifoRpc } from './batchService';

export interface WalkInSaleItem {
  productId: string;
  productName: string;
  variantId: string;
  variantLabel: string;
  sku: string;
  price: number;
  qty: number;
}

export interface WalkInSale {
  id: string;
  customerId: string;
  customerName: string;
  items: WalkInSaleItem[];
  subtotal: number;
  discount: number;
  total: number;
  paymentMethod: string;
  paymentStatus?: 'paid' | 'refunded';
  orderType?: 'walk_in';
  amountPaid?: number;
  paidAt?: string;
  cashReceived?: number;
  changeGiven?: number;
  notes: string;
  recordedBy: string;
  status: 'Delivered' | 'Completed' | 'Refunded';
  createdAt: string;
}

const SALES_KEY = 'strand_sales';

export function getWalkInSales(): WalkInSale[] {
  try {
    const raw = localStorage.getItem(SALES_KEY);
    return raw ? (JSON.parse(raw) as WalkInSale[]) : [];
  } catch {
    return [];
  }
}

export function createWalkInSale(input: {
  customerId: string;
  customerName: string;
  items: WalkInSaleItem[];
  discount: number;
  paymentMethod: string;
  cashReceived?: number;
  notes: string;
  recordedBy: string;
}): { ok: true; sale: WalkInSale; sales: WalkInSale[] } | { ok: false; error: string } {
  if (input.items.length === 0) {
    return { ok: false, error: 'Add at least one item to record a sale.' };
  }

  const products = getProducts();
  // Validate stock for all items
  for (const item of input.items) {
    const prod = products.find((p) => p.id === item.productId);
    const variant = prod?.variants.find((v) => v.id === item.variantId);
    if (!prod || !variant) {
      return { ok: false, error: `Product variant not found for ${item.productName}.` };
    }
    if (prod.status === 'Inactive') {
      return { ok: false, error: `${prod.name} is Inactive and cannot be sold.` };
    }
    if (item.qty <= 0) {
      return { ok: false, error: `Quantity for ${item.productName} must be at least 1.` };
    }
    if (item.qty > variant.stock) {
      return {
        ok: false,
        error: `Insufficient stock for ${item.productName} (${variant.label}). Available: ${variant.stock}.`,
      };
    }
  }

  const subtotal = input.items.reduce((sum, i) => sum + i.price * i.qty, 0);
  const discount = Math.max(0, Number(input.discount) || 0);
  if (discount > subtotal) {
    return { ok: false, error: 'Discount cannot exceed the subtotal.' };
  }

  const existing = getWalkInSales();
  const nextNum = String(existing.length + 1).padStart(3, '0');
  const year = new Date().getFullYear();
  const saleId = `SALE-${year}-${nextNum}`;

  // Deduct variant stock FIFO
  for (const item of input.items) {
    const prod = products.find((p) => p.id === item.productId);
    if (prod) {
      ensureBatchesForProduct(prod.id, prod.variants, prod.costPrice, prod.createdAt);
    }
    const res = deductStockFIFO(
      item.variantId,
      item.qty,
      saleId,
      item.productId,
      item.sku
    );
    if (res.ok === false) {
      return res;
    }
  }

  // Sync walk-in FIFO deduction to Supabase DB
  void processSaleFifoRpc({
    reference: saleId,
    items: input.items.map((i) => ({
      productId: i.productId,
      variantId: i.variantId,
      qty: i.qty,
    })),
    reason: 'Walk-in sale',
  });

  const total = subtotal - discount;
  const isCash = input.paymentMethod.trim().toLowerCase() === 'cash';
  const cashReceived = isCash && input.cashReceived !== undefined ? Number(input.cashReceived) : total;
  if (isCash && input.cashReceived !== undefined && cashReceived < total) {
    return { ok: false, error: 'Cash received cannot be less than the total due.' };
  }
  const changeGiven = isCash ? Math.max(0, cashReceived - total) : 0;
  const now = new Date().toISOString();

  const sale: WalkInSale = {
    id: saleId,
    customerId: input.customerId,
    customerName: input.customerName,
    items: input.items,
    subtotal,
    discount,
    total,
    paymentMethod: input.paymentMethod,
    paymentStatus: 'paid',
    orderType: 'walk_in',
    amountPaid: total,
    paidAt: now,
    cashReceived: isCash ? cashReceived : undefined,
    changeGiven: isCash ? changeGiven : undefined,
    notes: input.notes.trim(),
    recordedBy: input.recordedBy,
    status: 'Delivered',
    createdAt: now,
  };

  const updatedSales = [sale, ...existing];
  localStorage.setItem(SALES_KEY, JSON.stringify(updatedSales));
  logActivity({
    module: 'Sales',
    action: `Recorded walk-in sale ${sale.id} (₱${sale.total.toFixed(2)})`,
    result: 'Success',
    person: input.recordedBy,
  });
  return { ok: true, sale, sales: updatedSales };
}

export function refundWalkInSale(
  saleId: string,
  amount: number,
  reason: string,
  actorRole: string,
  actorName: string
): { ok: true; sales: WalkInSale[] } | { ok: false; error: string } {
  if (actorRole !== 'owner') {
    return { ok: false, error: 'Only the Owner can refund a walk-in sale.' };
  }
  const sales = getWalkInSales();
  const target = sales.find((s) => s.id === saleId);
  if (!target) return { ok: false, error: 'Sale not found.' };
  if (target.status === 'Refunded') return { ok: false, error: 'Sale is already refunded.' };
  if (!reason.trim()) return { ok: false, error: 'Refund reason is required.' };
  if (amount <= 0 || amount > target.total) {
    return { ok: false, error: 'Refund amount must be between ₱1 and the sale total.' };
  }

  // Save approved refund record (does NOT change stock)
  const refundsRaw = localStorage.getItem('strand_refunds');
  const refunds = refundsRaw ? JSON.parse(refundsRaw) : [];
  const nowIso = new Date().toISOString();
  refunds.unshift({
    id: `ref-${Date.now()}`,
    orderId: saleId,
    organizationId: 'jacoh-strand',
    amount: Number(amount),
    reason: reason.trim(),
    status: 'Approved',
    requestedBy: actorName,
    decidedBy: actorName,
    requestedAt: nowIso,
    decidedAt: nowIso,
  });
  localStorage.setItem('strand_refunds', JSON.stringify(refunds));

  const updatedSales = sales.map((s) =>
    s.id === saleId ? { ...s, status: 'Refunded' as const } : s
  );
  localStorage.setItem(SALES_KEY, JSON.stringify(updatedSales));

  logActivity({
    module: 'Sales',
    action: `Refunded walk-in sale ${saleId} (₱${amount.toFixed(2)})`,
    result: 'Success',
    person: actorName,
  });
  return { ok: true, sales: updatedSales };
}
