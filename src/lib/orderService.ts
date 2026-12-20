import { mockOrders, Order } from './mockData';
import { getProducts, saveAllProducts } from './productService';
import { logActivity } from './activityService';
import {
  deductStockFIFO,
  ensureBatchesForProduct,
  getBatchDeductions,
  getBatches,
  processSaleFifoRpc,
  cancelOrderFifoRpc,
  restoreBatchesForOrder,
} from './batchService';
import { addStockLog, getStockLogs } from './stockLogService';
import { supabase, isSupabaseConfigured } from './supabase';

export type OrderStatus = 'Placed' | 'Packed' | 'Shipped' | 'Delivered' | 'Cancelled' | 'Refunded';
export type FulfillmentStatus =
  | 'pending'
  | 'accepted'
  | 'preparing'
  | 'ready_for_delivery'
  | 'completed'
  | 'rejected'
  | 'cancelled';
export type CanonicalStatus = 'Pending' | 'Processing' | 'Completed' | 'Cancelled' | 'Refunded';
export type PaymentMethodCode = 'gcash' | 'maya' | 'qrph' | 'cod' | 'cash';
export type PaymentStatus =
  | 'unpaid'
  | 'pending'
  | 'paid'
  | 'failed'
  | 'cancelled'
  | 'expired'
  | 'refunded'
  | 'needs_refund_review';
export type OrderType = 'online' | 'walk_in';

export function normalizePaymentMethod(method?: string): PaymentMethodCode {
  const m = (method || '').trim().toLowerCase();
  if (m === 'maya' || m === 'paymaya') return 'maya';
  if (m === 'qrph' || m === 'qr ph') return 'qrph';
  if (m === 'cod' || m === 'cash on delivery') return 'cod';
  if (m === 'cash') return 'cash';
  return 'gcash';
}

export function formatPaymentMethodLabel(method?: string): string {
  const code = normalizePaymentMethod(method);
  if (code === 'gcash') return 'GCash';
  if (code === 'maya') return 'Maya';
  if (code === 'qrph') return 'QR Ph';
  if (code === 'cod') return 'Cash on Delivery';
  return 'Cash';
}

export function toCanonicalStatus(status: string): CanonicalStatus {
  const s = (status || '').toLowerCase();
  if (s === 'placed' || s === 'pending') return 'Pending';
  if (s === 'packed' || s === 'shipped' || s === 'processing') return 'Processing';
  if (s === 'delivered' || s === 'completed') return 'Completed';
  if (s === 'cancelled') return 'Cancelled';
  if (s === 'refunded') return 'Refunded';
  return 'Pending';
}

export interface StatusHistoryEntry {
  status: string;
  timestamp: string;
  actor: string;
  note: string;
}

export interface RefundRecord {
  id: string;
  orderId: string;
  organizationId: string;
  amount: number;
  reason: string;
  status: 'Pending' | 'Approved' | 'Rejected';
  requestedBy: string;
  decidedBy?: string;
  requestedAt: string;
  decidedAt?: string;
}

export interface ManagedOrder {
  id: string;
  customerId: string;
  customerName: string;
  items: Array<{
    productId: string;
    productName: string;
    variantId?: string;
    variant: string;
    qty: number;
    price: number;
  }>;
  subtotal: number;
  total: number;
  status: OrderStatus;
  orderStatus: FulfillmentStatus;
  acceptedBy?: string | null;
  acceptedAt?: string | null;
  rejectionReason?: string | null;
  refundFlagged?: boolean;
  paymentMethod: string;
  paymentStatus: PaymentStatus;
  paymentReference?: string | null;
  amountPaid?: number | null;
  paidAt?: string | null;
  orderType: OrderType;
  gcashRef: string;
  deliveryAddress: string;
  courier: string;
  trackingNumber: string;
  cancelReason?: string;
  statusHistory?: StatusHistoryEntry[];
  createdAt: string;
}

const ORDERS_KEY = 'strand_orders';

function syncOrderStatusToServer(
  orderId: string,
  status: string,
  courier?: string,
  trackingNumber?: string
): void {
  if (typeof fetch !== 'function') return;
  void fetch('/api/admin-order-status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ orderId, status, courier, trackingNumber }),
  }).catch(() => {
    // Non-blocking fallback when offline or local dev
  });
}

export function mapLegacyStatus(status: string): OrderStatus {
  const s = (status || '').toLowerCase();
  if (s === 'pending' || s === 'placed') return 'Placed';
  if (s === 'processing' || s === 'packed') return 'Packed';
  if (s === 'shipped') return 'Shipped';
  if (s === 'delivered') return 'Delivered';
  if (s === 'cancelled') return 'Cancelled';
  if (s === 'refunded') return 'Refunded';
  return 'Placed';
}

function inferFulfillmentStatus(status: OrderStatus, existing?: FulfillmentStatus): FulfillmentStatus {
  if (existing) return existing;
  if (status === 'Placed') return 'pending';
  if (status === 'Packed') return 'preparing';
  if (status === 'Shipped') return 'ready_for_delivery';
  if (status === 'Delivered' || status === 'Refunded') return 'completed';
  return 'cancelled';
}

function normalizeOrder(o: Order | ManagedOrder): ManagedOrder {
  const status = mapLegacyStatus(o.status);
  const orderStatus = inferFulfillmentStatus(status, (o as ManagedOrder).orderStatus);
  const methodCode = normalizePaymentMethod(o.paymentMethod);
  const existingPaymentStatus = (o as ManagedOrder).paymentStatus;
  const inferredPaymentStatus: PaymentStatus =
    existingPaymentStatus ||
    (status === 'Refunded'
      ? 'refunded'
      : status === 'Cancelled'
        ? 'cancelled'
        : methodCode === 'cod' && status !== 'Delivered'
          ? 'pending'
          : o.gcashRef || status === 'Delivered'
            ? 'paid'
            : 'pending');

  return {
    ...o,
    status,
    orderStatus,
    acceptedBy: (o as ManagedOrder).acceptedBy ?? null,
    acceptedAt: (o as ManagedOrder).acceptedAt ?? null,
    rejectionReason: (o as ManagedOrder).rejectionReason ?? null,
    refundFlagged: (o as ManagedOrder).refundFlagged ?? false,
    paymentMethod: methodCode,
    paymentStatus: inferredPaymentStatus,
    paymentReference: (o as ManagedOrder).paymentReference ?? (o.gcashRef || null),
    amountPaid:
      (o as ManagedOrder).amountPaid ??
      (inferredPaymentStatus === 'paid' ? o.total : null),
    paidAt:
      (o as ManagedOrder).paidAt ??
      (inferredPaymentStatus === 'paid' ? o.createdAt : null),
    orderType: (o as ManagedOrder).orderType || 'online',
    courier: (o as ManagedOrder).courier || 'J&T Express',
    trackingNumber: (o as ManagedOrder).trackingNumber || '',
  };
}

export function runOneTimeStockDataFix(): void {
  const FIX_KEY = 'strand_stock_fix_v2';
  if (localStorage.getItem(FIX_KEY)) return;
  localStorage.setItem(FIX_KEY, new Date().toISOString());

  // 1. Ensure product.stock === sum(variants.stock) for all products
  const products = getProducts();
  let productsChanged = false;
  const fixedProducts = products.map((p) => {
    if (p.variants.length > 0) {
      const sum = p.variants.reduce((acc, v) => acc + Number(v.stock || 0), 0);
      if (p.stock !== sum) {
        productsChanged = true;
        return { ...p, stock: sum };
      }
    }
    return p;
  });
  if (productsChanged) {
    saveAllProducts(fixedProducts);
  }

  // 2. Ensure batches cover current variant stock before fixing un-deducted orders
  for (const p of fixedProducts) {
    ensureBatchesForProduct(p.id, p.variants, p.costPrice, p.createdAt);
  }

  // 3. Find accepted/later-status online orders that were never deducted (e.g. SC-889589)
  const rawOrders = localStorage.getItem(ORDERS_KEY);
  if (!rawOrders) return;
  const orders = (JSON.parse(rawOrders) as Array<Order | ManagedOrder>).map(normalizeOrder);
  const existingLogs = getStockLogs();
  const existingDeductions = getBatchDeductions();

  for (const o of orders) {
    if (
      o.orderStatus === 'accepted' ||
      o.orderStatus === 'preparing' ||
      o.orderStatus === 'ready_for_delivery' ||
      o.orderStatus === 'completed'
    ) {
      // Skip legacy seeded orders
      if (o.id.startsWith('ORD-2024-') || o.id.startsWith('ORD-SAMPLE-')) continue;
      const hasLog = existingLogs.some((l) => l.orderId === o.id && l.reason === 'order_accepted');
      const hasDeduction = existingDeductions.some((d) => d.orderId === o.id);
      if (!hasLog && !hasDeduction) {
        const currentProducts = getProducts();
        for (const item of o.items) {
          const prod = currentProducts.find((p) => p.id === item.productId);
          if (!prod) continue;
          const variant =
            (item.variantId && prod.variants.find((v) => v.id === item.variantId)) ||
            prod.variants.find((v) => v.label.toLowerCase() === (item.variant || '').toLowerCase()) ||
            prod.variants[0];
          const qty = Math.max(1, Number(item.qty || 1));
          if (variant) {
            const res = deductStockFIFO(variant.id, qty, o.id, prod.id, variant.sku);
            if (res.ok) {
              addStockLog({
                productId: prod.id,
                variantId: variant.id,
                changeQuantity: -qty,
                reason: 'order_accepted',
                orderId: o.id,
                userId: o.acceptedBy || 'system-migration',
              });
            }
          }
        }
      }
    }
  }
}

export function getOnlineOrders(): ManagedOrder[] {
  try {
    runOneTimeStockDataFix();
    const raw = localStorage.getItem(ORDERS_KEY);
    if (!raw) {
      const seeded = mockOrders.map(normalizeOrder);
      localStorage.setItem(ORDERS_KEY, JSON.stringify(seeded));
      return seeded;
    }
    const parsed = JSON.parse(raw) as Array<Order | ManagedOrder>;
    return parsed.map(normalizeOrder);
  } catch {
    return mockOrders.map(normalizeOrder);
  }
}

export function saveOnlineOrders(orders: ManagedOrder[]): void {
  localStorage.setItem(ORDERS_KEY, JSON.stringify(orders));
}

export function createOnlineOrder(
  order: Omit<ManagedOrder, 'status' | 'orderStatus' | 'paymentStatus' | 'orderType'> & {
    paymentStatus?: PaymentStatus;
    orderType?: OrderType;
  }
): { ok: true; orders: ManagedOrder[]; order: ManagedOrder } | { ok: false; error: string } {
  const products = getProducts();
  let computedSubtotal = 0;

  // Validate stock for all items before creating the order (do NOT deduct yet)
  const shortages: string[] = [];
  for (const item of order.items) {
    const prod = products.find((p) => p.id === item.productId);
    if (!prod) {
      return { ok: false, error: `Product not found: ${item.productName}` };
    }
    const variant =
      (item.variantId && prod.variants.find((v) => v.id === item.variantId)) ||
      prod.variants.find((v) => v.label.toLowerCase() === (item.variant || '').toLowerCase()) ||
      prod.variants[0];
    const available = variant ? Number(variant.stock || 0) : Number(prod.stock || 0);
    const qty = Math.max(1, Number(item.qty || 1));
    if (available < qty) {
      shortages.push(
        `${prod.name} (${variant?.label || item.variant || 'Standard'}) needs ${qty} but only ${available} in stock.`
      );
    }
  }
  if (shortages.length > 0) {
    return { ok: false, error: shortages.join(' ') };
  }

  const authoritativeItems = order.items.map((item) => {
    const prod = products.find((p) => p.id === item.productId);
    const variant = prod?.variants.find(
      (v) => v.label === item.variant || v.id === item.variant
    );
    const unitPrice = Number(variant?.price ?? prod?.price ?? item.price);
    const qty = Math.max(1, Number(item.qty || 1));
    computedSubtotal += unitPrice * qty;
    return { ...item, qty, price: unitPrice };
  });

  const existing = getOnlineOrders();
  const methodCode = normalizePaymentMethod(order.paymentMethod);
  const now = new Date().toISOString();
  const newOrder: ManagedOrder = {
    ...order,
    items: authoritativeItems,
    subtotal: computedSubtotal > 0 ? computedSubtotal : order.subtotal,
    total: computedSubtotal > 0 ? computedSubtotal : order.total,
    status: 'Placed',
    orderStatus: 'pending',
    acceptedBy: null,
    acceptedAt: null,
    rejectionReason: null,
    refundFlagged: false,
    paymentMethod: methodCode,
    paymentStatus: order.paymentStatus ?? 'pending',
    paymentReference: order.paymentReference ?? (order.gcashRef || null),
    amountPaid: order.amountPaid ?? null,
    paidAt: order.paidAt ?? null,
    orderType: order.orderType ?? 'online',
    statusHistory: [
      {
        status: 'Pending',
        timestamp: now,
        actor: 'Customer',
        note: 'Order placed and sent to store queue',
      },
    ],
  };
  const updated = [newOrder, ...existing];
  saveOnlineOrders(updated);
  return { ok: true, orders: updated, order: newOrder };
}

export function acceptOnlineOrder(
  orderId: string,
  userId: string,
  userName: string
): { ok: true; order: ManagedOrder; orders: ManagedOrder[] } | { ok: false; error: string } {
  const orders = getOnlineOrders();
  const target = orders.find((o) => o.id === orderId);
  if (!target) return { ok: false, error: 'Order not found.' };

  // Prevent double-acceptance
  if (target.orderStatus !== 'pending') {
    return { ok: false, error: `Order ${orderId} has already been processed (${target.orderStatus}).` };
  }

  // Ensure batches exist for each ordered product before checking/deducting
  const productsBefore = getProducts();
  for (const item of target.items) {
    const prod = productsBefore.find((p) => p.id === item.productId);
    if (prod) {
      ensureBatchesForProduct(prod.id, prod.variants, prod.costPrice, prod.createdAt);
    }
  }

  // Re-check every item against variant stock and batches
  const allBatches = getBatches();
  const products = getProducts();
  const shortages: string[] = [];
  const deductions: Array<{
    productId: string;
    productName: string;
    variantId: string;
    variantLabel: string;
    sku: string;
    qty: number;
  }> = [];

  for (const item of target.items) {
    const prod = products.find((p) => p.id === item.productId);
    if (!prod) {
      shortages.push(`Product not found: ${item.productName}.`);
      continue;
    }
    const variant =
      (item.variantId && prod.variants.find((v) => v.id === item.variantId)) ||
      prod.variants.find((v) => v.label.toLowerCase() === (item.variant || '').toLowerCase()) ||
      prod.variants[0];
    const variantAvailable = variant ? Number(variant.stock || 0) : Number(prod.stock || 0);
    const batchAvailable = variant
      ? allBatches
          .filter((b) => b.productId === prod.id && b.variantId === variant.id && b.remainingQty > 0)
          .reduce((s, b) => s + Number(b.remainingQty || 0), 0)
      : variantAvailable;
    const available = Math.min(variantAvailable, batchAvailable);
    const qty = Math.max(1, Number(item.qty || 1));
    const variantLabel = variant?.label || item.variant || 'Standard';

    if (available < qty) {
      shortages.push(
        `${prod.name} (${variantLabel}) needs ${qty} but only ${available} in stock.`
      );
      continue;
    }
    if (variant) {
      deductions.push({
        productId: prod.id,
        productName: prod.name,
        variantId: variant.id,
        variantLabel,
        sku: variant.sku,
        qty,
      });
    }
  }

  if (shortages.length > 0) {
    return {
      ok: false,
      error: `Cannot accept: ${shortages.join(' ')}`,
    };
  }

  // Snapshot before deducting so multi-item acceptance is atomic
  const snapProducts = localStorage.getItem('strand_products');
  const snapBatches = localStorage.getItem('strand_inventory_batches');
  const snapDeductions = localStorage.getItem('strand_batch_deductions');
  const snapMovements = localStorage.getItem('strand_stock_movements');

  // Deduct stock FIFO and write stock logs
  for (const d of deductions) {
    const res = deductStockFIFO(d.variantId, d.qty, target.id, d.productId, d.sku);
    if (res.ok === false) {
      // Roll back any partial deductions
      if (snapProducts !== null) localStorage.setItem('strand_products', snapProducts);
      if (snapBatches !== null) localStorage.setItem('strand_inventory_batches', snapBatches);
      if (snapDeductions !== null) localStorage.setItem('strand_batch_deductions', snapDeductions);
      if (snapMovements !== null) localStorage.setItem('strand_stock_movements', snapMovements);
      return {
        ok: false,
        error: `Cannot accept: ${d.productName} (${d.variantLabel}) needs ${d.qty} but only ${res.available ?? 0} in stock.`,
      };
    }
    addStockLog({
      productId: d.productId,
      variantId: d.variantId,
      changeQuantity: -d.qty,
      reason: 'Order accepted',
      orderId: target.id,
      userId,
    });
  }

  // Sync FIFO deduction to Supabase DB
  void processSaleFifoRpc({
    reference: target.id,
    items: deductions.map((d) => ({
      productId: d.productId,
      variantId: d.variantId,
      qty: d.qty,
    })),
    reason: 'Online order accepted',
  });

  const now = new Date().toISOString();
  const acceptedOrder: ManagedOrder = {
    ...target,
    orderStatus: 'accepted',
    acceptedBy: userId,
    acceptedAt: now,
    statusHistory: [
      ...(target.statusHistory || []),
      {
        status: 'Accepted',
        timestamp: now,
        actor: userName,
        note: 'Order accepted and stock deducted',
      },
    ],
  };

  const updated = orders.map((o) => (o.id === orderId ? acceptedOrder : o));
  saveOnlineOrders(updated);
  syncOrderStatusToServer(orderId, 'processing', acceptedOrder.courier, acceptedOrder.trackingNumber);
  logActivity({
    module: 'Orders',
    action: `Accepted order ${orderId}`,
    result: 'Success',
    person: userName,
  });
  return { ok: true, order: acceptedOrder, orders: updated };
}

export function rejectOnlineOrder(
  orderId: string,
  reason: string,
  userName: string
): { ok: true; order: ManagedOrder; orders: ManagedOrder[] } | { ok: false; error: string } {
  if (!reason.trim()) {
    return { ok: false, error: 'Rejection reason is required.' };
  }
  const orders = getOnlineOrders();
  const target = orders.find((o) => o.id === orderId);
  if (!target) return { ok: false, error: 'Order not found.' };
  if (target.orderStatus !== 'pending') {
    return { ok: false, error: `Order ${orderId} has already been processed.` };
  }

  const now = new Date().toISOString();
  const needsRefund = target.paymentStatus === 'paid';
  const rejectedOrder: ManagedOrder = {
    ...target,
    orderStatus: 'rejected',
    status: 'Cancelled',
    rejectionReason: reason.trim(),
    refundFlagged: needsRefund,
    statusHistory: [
      ...(target.statusHistory || []),
      {
        status: 'Rejected',
        timestamp: now,
        actor: userName,
        note: needsRefund
          ? `Rejected: ${reason.trim()} (Flagged for refund)`
          : `Rejected: ${reason.trim()}`,
      },
    ],
  };

  const updated = orders.map((o) => (o.id === orderId ? rejectedOrder : o));
  saveOnlineOrders(updated);
  syncOrderStatusToServer(orderId, 'cancelled');
  logActivity({
    module: 'Orders',
    action: `Rejected order ${orderId}`,
    result: needsRefund ? 'Flagged for refund' : 'Success',
    person: userName,
  });
  return { ok: true, order: rejectedOrder, orders: updated };
}

export function getOnlineOrderById(orderId: string): ManagedOrder | undefined {
  return getOnlineOrders().find((o) => o.id === orderId);
}

export function markOrderPaid(
  orderId: string,
  paymentReference: string,
  amountPaid?: number,
  actor = 'System'
): { ok: true; order: ManagedOrder; orders: ManagedOrder[]; duplicate?: boolean } | { ok: false; error: string } {
  const orders = getOnlineOrders();
  const target = orders.find((o) => o.id === orderId);
  if (!target) return { ok: false, error: 'Order not found.' };

  // Idempotency guard: do not process the same paid order twice
  if (target.paymentStatus === 'paid') {
    return { ok: true, order: target, orders, duplicate: true };
  }

  const now = new Date().toISOString();
  const paidOrder: ManagedOrder = {
    ...target,
    paymentStatus: 'paid',
    paymentReference: paymentReference || target.paymentReference || `PAY-${Date.now()}`,
    gcashRef: paymentReference || target.gcashRef,
    amountPaid: amountPaid ?? target.total,
    paidAt: now,
    statusHistory: [
      ...(target.statusHistory || []),
      {
        status: 'Paid',
        timestamp: now,
        actor,
        note: `Payment confirmed (${formatPaymentMethodLabel(target.paymentMethod)}, Ref: ${paymentReference})`,
      },
    ],
  };

  const updated = orders.map((o) => (o.id === orderId ? paidOrder : o));
  saveOnlineOrders(updated);
  logActivity({
    module: 'Orders',
    action: `Payment marked paid for ${orderId} (${formatPaymentMethodLabel(target.paymentMethod)})`,
    result: `Ref: ${paymentReference}`,
    person: actor,
  });
  return { ok: true, order: paidOrder, orders: updated };
}

export function markOrderPaymentFailed(
  orderId: string,
  paymentStatus: 'failed' | 'cancelled' = 'failed',
  actor = 'System'
): { ok: true; order: ManagedOrder; orders: ManagedOrder[] } | { ok: false; error: string } {
  const orders = getOnlineOrders();
  const target = orders.find((o) => o.id === orderId);
  if (!target) return { ok: false, error: 'Order not found.' };
  if (target.paymentStatus === 'paid') {
    return { ok: false, error: 'Paid orders cannot be marked failed.' };
  }

  const now = new Date().toISOString();
  const updatedOrder: ManagedOrder = {
    ...target,
    paymentStatus,
    statusHistory: [
      ...(target.statusHistory || []),
      {
        status: paymentStatus === 'cancelled' ? 'Payment Cancelled' : 'Payment Failed',
        timestamp: now,
        actor,
        note: `Online payment ${paymentStatus}`,
      },
    ],
  };
  const updated = orders.map((o) => (o.id === orderId ? updatedOrder : o));
  saveOnlineOrders(updated);
  return { ok: true, order: updatedOrder, orders: updated };
}

export function switchOrderToCod(
  orderId: string
): { ok: true; order: ManagedOrder; orders: ManagedOrder[] } | { ok: false; error: string } {
  const orders = getOnlineOrders();
  const target = orders.find((o) => o.id === orderId);
  if (!target) return { ok: false, error: 'Order not found.' };
  if (target.paymentStatus === 'paid') {
    return { ok: false, error: 'Order is already paid.' };
  }

  const now = new Date().toISOString();
  const updatedOrder: ManagedOrder = {
    ...target,
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    paymentReference: null,
    statusHistory: [
      ...(target.statusHistory || []),
      {
        status: 'Payment Method Updated',
        timestamp: now,
        actor: 'Customer',
        note: 'Switched payment method to Cash on Delivery',
      },
    ],
  };
  const updated = orders.map((o) => (o.id === orderId ? updatedOrder : o));
  saveOnlineOrders(updated);
  return { ok: true, order: updatedOrder, orders: updated };
}

export function advanceOrderStatus(
  orderId: string,
  payload?: { courier?: string; trackingNumber?: string; actor?: string }
): { ok: true; orders: ManagedOrder[] } | { ok: false; error: string } {
  const orders = getOnlineOrders();
  const target = orders.find((o) => o.id === orderId);
  if (!target) return { ok: false, error: 'Order not found.' };

  let nextStatus: OrderStatus = target.status;
  let nextOrderStatus: FulfillmentStatus = target.orderStatus;

  if (target.orderStatus === 'pending') {
    return { ok: false, error: 'Accept the order first before preparing it.' };
  } else if (target.orderStatus === 'accepted' || target.status === 'Placed') {
    nextStatus = 'Packed';
    nextOrderStatus = 'preparing';
  } else if (target.orderStatus === 'preparing' || target.status === 'Packed') {
    if (!payload?.trackingNumber?.trim()) {
      return { ok: false, error: 'Tracking number is required when marking an order Ready / Out for Delivery.' };
    }
    nextStatus = 'Shipped';
    nextOrderStatus = 'ready_for_delivery';
  } else if (target.orderStatus === 'ready_for_delivery' || target.status === 'Shipped') {
    nextStatus = 'Delivered';
    nextOrderStatus = 'completed';
  } else {
    return { ok: false, error: 'Order cannot be advanced further.' };
  }

  const now = new Date().toISOString();
  const updated = orders.map((o) =>
    o.id === orderId
      ? {
          ...o,
          status: nextStatus,
          orderStatus: nextOrderStatus,
          courier: payload?.courier || o.courier,
          trackingNumber: payload?.trackingNumber?.trim() || o.trackingNumber,
          statusHistory: [
            ...(o.statusHistory || []),
            {
              status: nextOrderStatus,
              timestamp: now,
              actor: payload?.actor || 'Staff',
              note: `Order moved to ${nextOrderStatus.replace(/_/g, ' ')}`,
            },
          ],
        }
      : o
  );
  saveOnlineOrders(updated);
  const serverStatus =
    nextOrderStatus === 'preparing'
      ? 'processing'
      : nextOrderStatus === 'ready_for_delivery'
        ? 'shipped'
        : nextOrderStatus === 'completed'
          ? 'delivered'
          : nextOrderStatus;
  const matchedUpdated = updated.find((o) => o.id === orderId);
  syncOrderStatusToServer(
    orderId,
    serverStatus,
    matchedUpdated?.courier,
    matchedUpdated?.trackingNumber
  );
  logActivity({
    module: 'Orders',
    action: `Updated order ${orderId} to ${nextOrderStatus}`,
    result: 'Success',
    person: payload?.actor || 'Staff',
  });
  return { ok: true, orders: updated };
}

export function refundOnlineOrder(
  orderId: string
): { ok: true; orders: ManagedOrder[] } | { ok: false; error: string } {
  const orders = getOnlineOrders();
  const target = orders.find((o) => o.id === orderId);
  if (!target) return { ok: false, error: 'Order not found.' };

  if (target.status !== 'Delivered' && target.status !== 'Cancelled') {
    return {
      ok: false,
      error: 'Refund is allowed only from Delivered or Cancelled orders.',
    };
  }

  // Refund by itself does NOT change stock
  const updated = orders.map((o) =>
    o.id === orderId ? { ...o, status: 'Refunded' as const } : o
  );
  saveOnlineOrders(updated);
  logActivity({
    module: 'Orders',
    action: `Refunded order ${orderId}`,
    result: 'Success',
  });
  return { ok: true, orders: updated };
}

export function cancelOnlineOrder(
  orderId: string,
  reason = 'Cancelled by staff/owner',
  actor = 'Staff'
): { ok: true; orders: ManagedOrder[] } | { ok: false; error: string } {
  const orders = getOnlineOrders();
  const target = orders.find((o) => o.id === orderId);
  if (!target) return { ok: false, error: 'Order not found.' };

  if (target.status !== 'Placed' && target.status !== 'Packed') {
    return { ok: false, error: 'Only Placed or Packed orders can be cancelled.' };
  }
  if (!reason.trim()) {
    return { ok: false, error: 'Cancellation reason is required.' };
  }

  // Only restore stock if the order had already been accepted (stock deducted)
  if (target.orderStatus !== 'pending' && target.orderStatus !== 'rejected') {
    restoreBatchesForOrder(orderId);
    void cancelOrderFifoRpc(orderId);
    for (const item of target.items) {
      addStockLog({
        productId: item.productId,
        changeQuantity: Math.max(1, Number(item.qty || 1)),
        reason: 'order_cancelled',
        orderId,
        userId: actor,
      });
    }
  }

  const historyEntry: StatusHistoryEntry = {
    status: 'Cancelled',
    timestamp: new Date().toISOString(),
    actor,
    note: reason.trim(),
  };

  const updated = orders.map((o) =>
    o.id === orderId
      ? {
          ...o,
          status: 'Cancelled' as const,
          orderStatus: 'cancelled' as const,
          cancelReason: reason.trim(),
          statusHistory: [...(o.statusHistory || []), historyEntry],
        }
      : o
  );
  saveOnlineOrders(updated);
  syncOrderStatusToServer(orderId, 'cancelled');
  logActivity({
    module: 'Orders',
    action: `Cancelled order ${orderId}`,
    result: 'Success',
  });
  return { ok: true, orders: updated };
}

const REFUNDS_KEY = 'strand_refunds';

export function getRefunds(): RefundRecord[] {
  try {
    const raw = localStorage.getItem(REFUNDS_KEY);
    return raw ? (JSON.parse(raw) as RefundRecord[]) : [];
  } catch {
    return [];
  }
}

export function getApprovedRefundsTotal(): number {
  return getRefunds()
    .filter((r) => r.status === 'Approved')
    .reduce((sum, r) => sum + Number(r.amount || 0), 0);
}

export function requestOnlineRefund(
  orderId: string,
  amount: number,
  reason: string,
  requestedBy: string
): { ok: true; refunds: RefundRecord[]; orders: ManagedOrder[] } | { ok: false; error: string } {
  const orders = getOnlineOrders();
  const target = orders.find((o) => o.id === orderId);
  if (!target) return { ok: false, error: 'Order not found.' };
  if (target.status !== 'Delivered' && target.status !== 'Cancelled') {
    return { ok: false, error: 'Refund is allowed only from Delivered or Cancelled orders.' };
  }
  if (!reason.trim()) return { ok: false, error: 'Refund reason is required.' };
  if (amount <= 0 || amount > target.total) {
    return { ok: false, error: 'Refund amount must be between ₱1 and the order total.' };
  }

  const refunds = getRefunds();
  const hasActive = refunds.some(
    (r) => r.orderId === orderId && (r.status === 'Pending' || r.status === 'Approved')
  );
  if (hasActive) {
    return { ok: false, error: 'This order already has an active refund.' };
  }

  const newRefund: RefundRecord = {
    id: `ref-${Date.now()}`,
    orderId,
    organizationId: 'jacoh-strand',
    amount: Number(amount),
    reason: reason.trim(),
    status: 'Pending',
    requestedBy,
    requestedAt: new Date().toISOString(),
  };

  const updatedRefunds = [newRefund, ...refunds];
  localStorage.setItem(REFUNDS_KEY, JSON.stringify(updatedRefunds));

  const historyEntry: StatusHistoryEntry = {
    status: 'Refund Requested',
    timestamp: new Date().toISOString(),
    actor: requestedBy,
    note: `${reason.trim()} (₱${amount.toFixed(2)})`,
  };
  const updatedOrders = orders.map((o) =>
    o.id === orderId ? { ...o, statusHistory: [...(o.statusHistory || []), historyEntry] } : o
  );
  saveOnlineOrders(updatedOrders);
  return { ok: true, refunds: updatedRefunds, orders: updatedOrders };
}

export function decideOnlineRefund(
  refundId: string,
  decision: 'Approved' | 'Rejected',
  decidedByRole: string,
  decidedByName: string
): { ok: true; refunds: RefundRecord[]; orders: ManagedOrder[] } | { ok: false; error: string } {
  if (decidedByRole !== 'owner') {
    return { ok: false, error: 'Only the Owner can approve or reject refunds.' };
  }

  const refunds = getRefunds();
  const targetRef = refunds.find((r) => r.id === refundId);
  if (!targetRef || targetRef.status !== 'Pending') {
    return { ok: false, error: 'Pending refund request not found.' };
  }

  const nowIso = new Date().toISOString();
  const updatedRefunds = refunds.map((r) =>
    r.id === refundId
      ? { ...r, status: decision, decidedBy: decidedByName, decidedAt: nowIso }
      : r
  );
  localStorage.setItem(REFUNDS_KEY, JSON.stringify(updatedRefunds));

  const orders = getOnlineOrders();
  const historyEntry: StatusHistoryEntry = {
    status: decision === 'Approved' ? 'Refunded' : 'Refund Rejected',
    timestamp: nowIso,
    actor: decidedByName,
    note:
      decision === 'Approved'
        ? `Refund approved: ₱${targetRef.amount.toFixed(2)}`
        : `Refund rejected: ${targetRef.reason}`,
  };

  const updatedOrders = orders.map((o) =>
    o.id === targetRef.orderId
      ? {
          ...o,
          status: decision === 'Approved' ? ('Refunded' as const) : o.status,
          statusHistory: [...(o.statusHistory || []), historyEntry],
        }
      : o
  );
  saveOnlineOrders(updatedOrders);

  logActivity({
    module: 'Orders',
    action: `${decision} refund for ${targetRef.orderId} (₱${targetRef.amount.toFixed(2)})`,
    result: 'Success',
    person: decidedByName,
  });

  return { ok: true, refunds: updatedRefunds, orders: updatedOrders };
}

let ordersSyncInFlight: Promise<ManagedOrder[]> | null = null;

export async function syncOrdersFromSupabase(): Promise<ManagedOrder[]> {
  if (ordersSyncInFlight) return ordersSyncInFlight;

  ordersSyncInFlight = (async () => {
    try {
      let remoteRows: any[] = [];
      if (typeof fetch === 'function') {
        const res = await fetch('/api/orders-sync');
        if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json?.orders)) {
            remoteRows = json.orders;
          }
        }
      }

      if (remoteRows.length === 0 && isSupabaseConfigured && supabase) {
        const { data } = await supabase
          .from('orders')
          .select(
            'id, customer_id, customer_name, items, subtotal, total, status, payment_method, payment_status, gcash_ref, delivery_address, courier, tracking_number, paymongo_checkout_id, amount_paid, paid_at, created_at'
          )
          .order('created_at', { ascending: false })
          .limit(250);
        if (Array.isArray(data)) {
          remoteRows = data;
        }
      }

      const rawExisting = getOnlineOrders();
      const cleanedExisting = rawExisting.filter(
        (o) =>
          !o.id.toUpperCase().startsWith('SEED-') &&
          !o.customerName.toUpperCase().startsWith('SEED-')
      );
      if (cleanedExisting.length !== rawExisting.length) {
        saveOnlineOrders(cleanedExisting);
      }

      if (remoteRows.length > 0) {
        const byId = new Map(cleanedExisting.map((o) => [o.id, o]));
        let changed = false;

        for (const s of remoteRows) {
          if (!s?.id) continue;
          if (
            String(s.id).toUpperCase().startsWith('SEED-') ||
            String(s.customer_name || '').toUpperCase().startsWith('SEED-')
          ) {
            continue;
          }
          const existing = byId.get(s.id);
          const rawStatus = String(s.status || 'pending').toLowerCase();
          const mappedOrderStatus: FulfillmentStatus =
            rawStatus === 'cancelled'
              ? existing?.orderStatus === 'rejected'
                ? 'rejected'
                : 'cancelled'
              : rawStatus === 'rejected'
                ? 'rejected'
                : rawStatus === 'delivered' || rawStatus === 'completed'
                  ? 'completed'
                  : rawStatus === 'shipped'
                    ? 'ready_for_delivery'
                    : rawStatus === 'processing' || rawStatus === 'packed'
                      ? existing?.orderStatus === 'accepted'
                        ? 'accepted'
                        : 'preparing'
                      : rawStatus === 'accepted'
                        ? 'accepted'
                        : 'pending';
          const mappedStatus = mapLegacyStatus(rawStatus);
          const mappedPayStatus = (s.payment_status || 'unpaid') as PaymentStatus;

          if (existing) {
            if (
              existing.paymentStatus !== mappedPayStatus ||
              existing.orderStatus !== mappedOrderStatus ||
              existing.status !== mappedStatus ||
              (s.tracking_number && existing.trackingNumber !== s.tracking_number)
            ) {
              byId.set(
                s.id,
                normalizeOrder({
                  ...existing,
                  status: mappedStatus,
                  orderStatus: mappedOrderStatus,
                  paymentStatus: mappedPayStatus,
                  paymentReference: s.paymongo_checkout_id || existing.paymentReference,
                  amountPaid: s.amount_paid ?? existing.amountPaid,
                  paidAt: s.paid_at || existing.paidAt,
                  courier: s.courier || existing.courier,
                  trackingNumber: s.tracking_number || existing.trackingNumber,
                })
              );
              changed = true;
            }
          } else {
            byId.set(
              s.id,
              normalizeOrder({
                id: s.id,
                customerId: s.customer_id || `cust-${s.id}`,
                customerName: s.customer_name || 'Customer',
                items: Array.isArray(s.items) ? s.items : [],
                subtotal: Number(s.subtotal ?? s.total ?? 0),
                total: Number(s.total ?? s.subtotal ?? 0),
                status: mappedStatus,
                orderStatus: mappedOrderStatus,
                paymentMethod: normalizePaymentMethod(s.payment_method),
                paymentStatus: mappedPayStatus,
                paymentReference: s.paymongo_checkout_id || null,
                amountPaid: s.amount_paid ?? null,
                paidAt: s.paid_at || null,
                orderType: 'online',
                gcashRef: s.gcash_ref || '',
                deliveryAddress: s.delivery_address || '',
                courier: s.courier || 'J&T Express',
                trackingNumber: s.tracking_number || '',
                createdAt: s.created_at || new Date().toISOString(),
              })
            );
            changed = true;
          }
        }

        if (changed) {
          const merged = Array.from(byId.values()).sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
          );
          saveOnlineOrders(merged);
        }
      }
    } catch {
      // Keep local fallback when offline
    } finally {
      ordersSyncInFlight = null;
    }
    return getOnlineOrders();
  })();

  return ordersSyncInFlight;
}

function mapRemoteOrderToManaged(s: any, existing?: ManagedOrder): ManagedOrder {
  const rawStatus = String(s.status || 'pending').toLowerCase();
  const mappedOrderStatus: FulfillmentStatus =
    rawStatus === 'cancelled'
      ? existing?.orderStatus === 'rejected'
        ? 'rejected'
        : 'cancelled'
      : rawStatus === 'rejected'
        ? 'rejected'
        : rawStatus === 'delivered' || rawStatus === 'completed'
          ? 'completed'
          : rawStatus === 'shipped'
            ? 'ready_for_delivery'
            : rawStatus === 'processing' || rawStatus === 'packed'
              ? existing?.orderStatus === 'accepted'
                ? 'accepted'
                : 'preparing'
              : rawStatus === 'accepted'
                ? 'accepted'
                : 'pending';
  const mappedStatus = mapLegacyStatus(rawStatus);
  const mappedPayStatus = (s.payment_status || 'unpaid') as PaymentStatus;

  return normalizeOrder({
    id: s.id,
    customerId: s.customer_id || existing?.customerId || `cust-${s.id}`,
    customerName: s.customer_name || existing?.customerName || 'Customer',
    items: Array.isArray(s.items) ? s.items : existing?.items || [],
    subtotal: Number(s.subtotal ?? s.total ?? existing?.subtotal ?? 0),
    total: Number(s.total ?? s.subtotal ?? existing?.total ?? 0),
    status: mappedStatus,
    orderStatus: mappedOrderStatus,
    paymentMethod: normalizePaymentMethod(s.payment_method),
    paymentStatus: mappedPayStatus,
    paymentReference: s.paymongo_checkout_id || existing?.paymentReference || null,
    amountPaid: s.amount_paid ?? existing?.amountPaid ?? null,
    paidAt: s.paid_at || existing?.paidAt || null,
    orderType: 'online',
    gcashRef: s.gcash_ref || existing?.gcashRef || '',
    deliveryAddress: s.delivery_address || existing?.deliveryAddress || '',
    courier: s.courier || existing?.courier || 'J&T Express',
    trackingNumber: s.tracking_number || existing?.trackingNumber || '',
    createdAt: s.created_at || existing?.createdAt || new Date().toISOString(),
  });
}

let analyticsOrdersCache: { at: number; data: ManagedOrder[] } | null = null;
let analyticsOrdersInFlight: Promise<ManagedOrder[]> | null = null;

export async function fetchAllOrdersForAnalytics(): Promise<ManagedOrder[]> {
  if (analyticsOrdersCache && Date.now() - analyticsOrdersCache.at < 30000) {
    return analyticsOrdersCache.data;
  }
  if (analyticsOrdersInFlight) return analyticsOrdersInFlight;

  analyticsOrdersInFlight = (async () => {
    try {
      let remoteRows: any[] = [];
      if (typeof fetch === 'function') {
        const res = await fetch('/api/orders-sync?includeSeed=true&limit=2500');
        if (res.ok) {
          const json = await res.json();
          if (Array.isArray(json?.orders)) {
            remoteRows = json.orders;
          }
        }
      }

      if (remoteRows.length === 0 && isSupabaseConfigured && supabase) {
        const { data } = await supabase
          .from('orders')
          .select(
            'id, customer_id, customer_name, items, subtotal, total, status, payment_method, payment_status, gcash_ref, delivery_address, courier, tracking_number, paymongo_checkout_id, amount_paid, paid_at, created_at'
          )
          .order('created_at', { ascending: false })
          .limit(2500);
        if (Array.isArray(data)) {
          remoteRows = data;
        }
      }

      const localMap = new Map(getOnlineOrders().map((o) => [o.id, o]));
      const merged = new Map(localMap);
      for (const row of remoteRows) {
        if (!row?.id) continue;
        merged.set(row.id, mapRemoteOrderToManaged(row, localMap.get(row.id)));
      }
      const result = Array.from(merged.values()).sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      analyticsOrdersCache = { at: Date.now(), data: result };
      return result;
    } catch {
      return getOnlineOrders();
    } finally {
      analyticsOrdersInFlight = null;
    }
  })();

  return analyticsOrdersInFlight;
}

