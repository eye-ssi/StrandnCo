import { getProducts, saveAllProducts } from './productService';
import { logActivity } from './activityService';
import { supabase } from './supabase';

export interface InventoryBatch {
  id: string;
  organizationId: string;
  productId: string;
  variantId: string;
  sku: string;
  batchCode: string;
  source?: 'Purchase order' | 'Opening' | 'Adjustment';
  dateReceived: string;
  initialQty: number;
  remainingQty: number;
  unitCost: number;
  sourceRef: string;
  createdAt: string;
}

export interface BatchDeduction {
  id: string;
  orderId: string;
  productId: string;
  variantId: string;
  batchId: string;
  qty: number;
  unitCost: number;
  createdAt: string;
}

export type StockMovementType = 'Receive' | 'Sale' | 'Cancel Return' | 'Adjustment';

export interface StockMovement {
  id: string;
  date: string;
  productId: string;
  variantId: string;
  sku: string;
  reference: string;
  qty: number;
  type: StockMovementType;
  reason?: string;
}

const BATCHES_KEY = 'strand_inventory_batches';
const DEDUCTIONS_KEY = 'strand_batch_deductions';
const MOVEMENTS_KEY = 'strand_stock_movements';
const ORG_ID = 'jacoh-strand';

function backfillOpeningBatches(): InventoryBatch[] {
  const products = getProducts();
  const batches: InventoryBatch[] = [];
  for (const p of products) {
    const dateRec = (p.createdAt || new Date().toISOString()).split('T')[0];
    for (const v of p.variants) {
      const qty = Number(v.stock || 0);
      batches.push({
        id: `batch-open-${p.id}-${v.id}`,
        organizationId: ORG_ID,
        productId: p.id,
        variantId: v.id,
        sku: v.sku,
        batchCode: `OPENING-${v.sku}`,
        dateReceived: dateRec,
        initialQty: qty,
        remainingQty: qty,
        unitCost: Number(p.costPrice || 0),
        sourceRef: 'OPENING',
        createdAt: p.createdAt || new Date().toISOString(),
      });
    }
  }
  localStorage.setItem(BATCHES_KEY, JSON.stringify(batches));
  return batches;
}

export function ensureBatchesForProduct(
  productId: string,
  variants: Array<{ id: string; sku: string; stock: number }>,
  costPrice = 0,
  createdAt?: string
): void {
  const raw = localStorage.getItem(BATCHES_KEY);
  const batches: InventoryBatch[] = raw ? (JSON.parse(raw) as InventoryBatch[]) : backfillOpeningBatches();
  let changed = false;
  const dateRec = (createdAt || new Date().toISOString()).split('T')[0];

  for (const v of variants) {
    const targetStock = Math.max(0, Number(v.stock || 0));
    const batchSum = batches
      .filter((b) => b.productId === productId && b.variantId === v.id)
      .reduce((s, b) => s + Number(b.remainingQty || 0), 0);

    if (targetStock > batchSum) {
      const diff = targetStock - batchSum;
      batches.push({
        id: `batch-sync-${productId}-${v.id}-${Date.now().toString(36)}`,
        organizationId: ORG_ID,
        productId,
        variantId: v.id,
        sku: v.sku,
        batchCode: `SYNC-${v.sku}`,
        dateReceived: dateRec,
        initialQty: diff,
        remainingQty: diff,
        unitCost: Number(costPrice || 0),
        sourceRef: 'STOCK-SYNC',
        createdAt: createdAt || new Date().toISOString(),
      });
      changed = true;
    }
  }

  if (changed) {
    localStorage.setItem(BATCHES_KEY, JSON.stringify(batches));
  }
}

export function getBatches(): InventoryBatch[] {
  try {
    const raw = localStorage.getItem(BATCHES_KEY);
    if (!raw) return backfillOpeningBatches();
    return JSON.parse(raw) as InventoryBatch[];
  } catch {
    return backfillOpeningBatches();
  }
}

export function getBatchesForVariant(productId: string, variantId: string): InventoryBatch[] {
  return getBatches()
    .filter((b) => b.productId === productId && b.variantId === variantId)
    .sort((a, b) => {
      const d = a.dateReceived.localeCompare(b.dateReceived);
      return d !== 0 ? d : a.createdAt.localeCompare(b.createdAt);
    });
}

export function getBatchDeductions(): BatchDeduction[] {
  try {
    const raw = localStorage.getItem(DEDUCTIONS_KEY);
    return raw ? (JSON.parse(raw) as BatchDeduction[]) : [];
  } catch {
    return [];
  }
}

export function getStockMovements(): StockMovement[] {
  try {
    const raw = localStorage.getItem(MOVEMENTS_KEY);
    return raw ? (JSON.parse(raw) as StockMovement[]) : [];
  } catch {
    return [];
  }
}

function appendMovement(m: Omit<StockMovement, 'id'>): void {
  const list = getStockMovements();
  const entry: StockMovement = {
    id: `mov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ...m,
  };
  localStorage.setItem(MOVEMENTS_KEY, JSON.stringify([entry, ...list].slice(0, 500)));
}

export function syncVariantStockFromBatches(productId: string, variantId: string): void {
  const batches = getBatches().filter(
    (b) => b.productId === productId && b.variantId === variantId
  );
  const sum = batches.reduce((s, b) => s + Number(b.remainingQty || 0), 0);
  const products = getProducts();
  const updated = products.map((p) => {
    if (p.id !== productId) return p;
    const updatedVariants = p.variants.map((v) =>
      v.id === variantId ? { ...v, stock: sum } : v
    );
    const totalStock = updatedVariants.reduce((acc, v) => acc + Number(v.stock || 0), 0);
    return { ...p, variants: updatedVariants, stock: totalStock };
  });
  saveAllProducts(updated);
}

export async function fetchBatchesForVariantFromSupabase(
  productId: string,
  variantId: string
): Promise<InventoryBatch[]> {
  if (!supabase) return getBatchesForVariant(productId, variantId);
  const { data, error } = await supabase
    .from('inventory_batches')
    .select('id, product_id, variant_id, sku, batch_code, source, date_received, initial_qty, remaining_qty, unit_cost, received_row_id, created_at')
    .eq('product_id', productId)
    .eq('variant_id', variantId)
    .eq('is_test', false)
    .order('date_received', { ascending: true })
    .order('created_at', { ascending: true });

  if (error || !Array.isArray(data)) {
    if (error) console.warn('[batchService] Supabase batches fetch failed:', error.message);
    return getBatchesForVariant(productId, variantId);
  }

  return data.map((row) => ({
    id: String(row.id),
    organizationId: ORG_ID,
    productId: String(row.product_id),
    variantId: String(row.variant_id),
    sku: String(row.sku || ''),
    batchCode: String(row.batch_code || ''),
    source: (row.source as InventoryBatch['source']) || 'Opening',
    dateReceived: String(row.date_received || '').split('T')[0],
    initialQty: Number(row.initial_qty || 0),
    remainingQty: Number(row.remaining_qty || 0),
    unitCost: Number(row.unit_cost || 0),
    sourceRef: row.received_row_id ? String(row.received_row_id) : String(row.source || 'Opening'),
    createdAt: String(row.created_at || ''),
  }));
}

export function deductStockFIFO(
  variantId: string,
  qty: number,
  orderId: string,
  productId: string,
  sku: string
): { ok: true; totalCost: number } | { ok: false; error: string; available?: number } {
  const allBatches = getBatches();
  const variantBatches = allBatches
    .filter((b) => b.productId === productId && b.variantId === variantId && b.remainingQty > 0)
    .sort((a, b) => {
      const d = a.dateReceived.localeCompare(b.dateReceived);
      return d !== 0 ? d : a.createdAt.localeCompare(b.createdAt);
    });

  const totalAvailable = variantBatches.reduce((s, b) => s + Number(b.remainingQty), 0);
  if (totalAvailable < qty) {
    return {
      ok: false,
      error: `Needs ${qty} but only ${totalAvailable} in stock.`,
      available: totalAvailable,
    };
  }

  let remainingToDeduct = qty;
  let totalCost = 0;
  const newDeductions: BatchDeduction[] = [];
  const nowIso = new Date().toISOString();

  const updatedBatches = allBatches.map((b) => {
    if (b.productId !== productId || b.variantId !== variantId || b.remainingQty <= 0) {
      return b;
    }
    const orderedIdx = variantBatches.findIndex((vb) => vb.id === b.id);
    if (orderedIdx === -1) return b;
    return b;
  });

  // Deduct in sorted FIFO order
  for (const vb of variantBatches) {
    if (remainingToDeduct <= 0) break;
    const take = Math.min(vb.remainingQty, remainingToDeduct);
    remainingToDeduct -= take;
    totalCost += take * Number(vb.unitCost || 0);

    const target = updatedBatches.find((b) => b.id === vb.id);
    if (target) {
      target.remainingQty -= take;
    }

    newDeductions.push({
      id: `ded-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      orderId,
      productId,
      variantId,
      batchId: vb.id,
      qty: take,
      unitCost: Number(vb.unitCost || 0),
      createdAt: nowIso,
    });
  }

  localStorage.setItem(BATCHES_KEY, JSON.stringify(updatedBatches));
  const existingDeductions = getBatchDeductions();
  localStorage.setItem(DEDUCTIONS_KEY, JSON.stringify([...existingDeductions, ...newDeductions]));
  syncVariantStockFromBatches(productId, variantId);

  appendMovement({
    date: nowIso.split('T')[0],
    productId,
    variantId,
    sku,
    reference: orderId,
    qty: -qty,
    type: 'Sale',
  });

  return { ok: true, totalCost };
}

export function restoreBatchesForOrder(orderId: string): void {
  const deductions = getBatchDeductions();
  const orderDeductions = deductions.filter((d) => d.orderId === orderId);
  if (orderDeductions.length === 0) return;

  const batches = getBatches();
  const touchedPairs = new Set<string>();

  for (const ded of orderDeductions) {
    const target = batches.find((b) => b.id === ded.batchId);
    if (target) {
      target.remainingQty += ded.qty;
      touchedPairs.add(`${ded.productId}::${ded.variantId}::${target.sku}`);
    }
  }

  localStorage.setItem(BATCHES_KEY, JSON.stringify(batches));
  const today = new Date().toISOString().split('T')[0];

  for (const key of touchedPairs) {
    const [productId, variantId, sku] = key.split('::');
    syncVariantStockFromBatches(productId, variantId);
    const totalRestored = orderDeductions
      .filter((d) => d.productId === productId && d.variantId === variantId)
      .reduce((s, d) => s + d.qty, 0);
    appendMovement({
      date: today,
      productId,
      variantId,
      sku,
      reference: orderId,
      qty: totalRestored,
      type: 'Cancel Return',
    });
  }
}

export function adjustStock(input: {
  productId: string;
  variantId: string;
  sku: string;
  qtyDelta: number;
  reason: string;
  unitCost?: number;
}): { ok: true } | { ok: false; error: string } {
  if (!input.reason.trim()) {
    return { ok: false, error: 'Adjustment reason is required.' };
  }
  if (input.qtyDelta === 0) {
    return { ok: false, error: 'Adjustment quantity cannot be 0.' };
  }

  const today = new Date().toISOString().split('T')[0];
  if (input.qtyDelta > 0) {
    const batches = getBatches();
    const newBatch: InventoryBatch = {
      id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      organizationId: ORG_ID,
      productId: input.productId,
      variantId: input.variantId,
      sku: input.sku,
      batchCode: `ADJ-${input.sku}-${batches.length + 1}`,
      source: 'Adjustment',
      dateReceived: today,
      initialQty: Number(input.qtyDelta),
      remainingQty: Number(input.qtyDelta),
      unitCost: Number(input.unitCost || 0),
      sourceRef: `ADJ-${Date.now()}`,
      createdAt: new Date().toISOString(),
    };
    localStorage.setItem(BATCHES_KEY, JSON.stringify([...batches, newBatch]));
    syncVariantStockFromBatches(input.productId, input.variantId);
    logActivity({
      module: 'Inventory',
      action: `Adjusted +${input.qtyDelta} for ${input.sku} (${input.reason.trim()})`,
      result: 'Success',
    });
    return { ok: true };
  }

  const res = deductStockFIFO(
    input.variantId,
    Math.abs(input.qtyDelta),
    `ADJ-${Date.now()}`,
    input.productId,
    input.sku
  );
  if (res.ok === false) return res;

  logActivity({
    module: 'Inventory',
    action: `Adjusted ${input.qtyDelta} for ${input.sku} (${input.reason.trim()})`,
    result: 'Success',
  });
  return { ok: true };
}

export async function adjustStockRpc(input: {
  productId: string;
  variantId: string;
  qtyDelta: number;
  reason: string;
  unitCost?: number;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!input.reason.trim()) return { ok: false, error: 'Reason is required for stock adjustment.' };
  if (!input.qtyDelta) return { ok: false, error: 'Adjustment quantity cannot be zero.' };
  if (!supabase) return { ok: false, error: 'Database connection is not configured.' };

  const token = localStorage.getItem('strand_portal_token') || '';
  if (!token) return { ok: false, error: 'Please sign out and sign in again to adjust stock.' };

  const { error } = await supabase.rpc('adjust_stock', {
    p_token: token,
    p_product_id: input.productId,
    p_variant_id: input.variantId,
    p_qty_delta: input.qtyDelta,
    p_reason: input.reason.trim(),
    p_unit_cost: input.unitCost ?? null,
    p_is_test: false,
  });

  if (error) {
    console.error('[batchService] adjust_stock failed:', error);
    return {
      ok: false,
      error: error.message.toLowerCase().includes('not enough stock')
        ? 'Not enough stock available for this adjustment.'
        : 'Could not adjust stock. Please check the values and try again.',
    };
  }
  return { ok: true };
}

export async function processSaleFifoRpc(input: {
  reference: string;
  items: Array<{ productId: string; variantId: string; qty: number; orderItemId?: string }>;
  reason?: string;
}): Promise<{ ok: true; cogs: number } | { ok: false; error: string }> {
  if (!supabase) return { ok: true, cogs: 0 };
  const token = localStorage.getItem('strand_portal_token') || '';
  if (!token) return { ok: true, cogs: 0 };

  const { data, error } = await supabase.rpc('process_sale_fifo', {
    p_token: token,
    p_reference: input.reference,
    p_items: input.items.map((i) => ({
      product_id: i.productId,
      variant_id: i.variantId,
      qty: i.qty,
      order_item_id: i.orderItemId || '',
    })),
    p_reason: input.reason || 'Sale',
    p_is_test: false,
  });

  if (error) {
    console.error('[batchService] process_sale_fifo failed:', error);
    return {
      ok: false,
      error: error.message.toLowerCase().includes('not enough stock')
        ? 'Not enough stock available for one or more items.'
        : 'Could not process stock deduction. Please try again.',
    };
  }
  return { ok: true, cogs: Number(data?.cogs || 0) };
}

export async function cancelOrderFifoRpc(
  orderId: string
): Promise<{ ok: true; restoredQty: number } | { ok: false; error: string }> {
  if (!supabase) return { ok: true, restoredQty: 0 };
  const token = localStorage.getItem('strand_portal_token') || '';
  if (!token) return { ok: true, restoredQty: 0 };

  const { data, error } = await supabase.rpc('cancel_order_fifo', {
    p_token: token,
    p_order_id: orderId,
  });

  if (error) {
    console.error('[batchService] cancel_order_fifo failed:', error);
    return { ok: false, error: 'Could not restore stock for this order.' };
  }
  return { ok: true, restoredQty: Number(data?.restored_qty || 0) };
}
