import { getProducts } from './productService';
import { getSuppliers, getStockStatus } from './inventoryService';
import { getStoreSettings } from './storeSettings';
import { supabase } from './supabase';

export interface AlertVariantItem {
  productId: string;
  variantId: string;
  productName: string;
  variantLabel: string;
  sku: string;
  stock: number;
  status: 'Low Stock' | 'Out of Stock';
  supplierId: string;
  supplierName: string;
  supplierPhone: string;
  supplierCourier: string;
}

export interface AlertSummary {
  threshold: number;
  lowStockCount: number;
  outOfStockCount: number;
  totalAlertCount: number;
  items: AlertVariantItem[];
}

export interface BellNotification {
  id: string;
  key: string;
  productName: string;
  variantLabel: string;
  remainingQty: number;
  supplierName: string;
  supplierPhone?: string;
  status: 'Low Stock' | 'Out of Stock';
  createdAt: string;
}

const CROSSINGS_KEY = 'strand_alert_crossings';
const BELL_KEY = 'strand_bell_notifications';
const SUMMARY_CACHE_KEY = 'strand_alert_summary_cache';

export async function fetchAlertSummaryFromSupabase(): Promise<AlertSummary> {
  if (!supabase) return getAlertSummary();
  const { data, error } = await supabase
    .from('low_stock_status')
    .select('product_id, product_name, variant_id, variant_label, sku, on_hand, threshold, state, supplier_id, supplier_name, supplier_phone, supplier_courier');

  if (error || !Array.isArray(data)) {
    if (error) console.warn('[alertsService] low_stock_status fetch failed:', error.message);
    return getAlertSummary();
  }

  let threshold = 5;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  const items: AlertVariantItem[] = [];

  for (const r of data) {
    threshold = Number(r.threshold || 5);
    const state = String(r.state || 'In Stock');
    if (state === 'Low Stock' || state === 'Out of Stock') {
      if (state === 'Low Stock') lowStockCount += 1;
      else outOfStockCount += 1;

      items.push({
        productId: String(r.product_id),
        variantId: String(r.variant_id),
        productName: String(r.product_name),
        variantLabel: String(r.variant_label || ''),
        sku: String(r.sku || ''),
        stock: Number(r.on_hand || 0),
        status: state as 'Low Stock' | 'Out of Stock',
        supplierId: String(r.supplier_id || ''),
        supplierName: String(r.supplier_name || 'Unassigned'),
        supplierPhone: String(r.supplier_phone || '—'),
        supplierCourier: String(r.supplier_courier || 'J&T Express'),
      });
    }
  }

  const summary: AlertSummary = {
    threshold,
    lowStockCount,
    outOfStockCount,
    totalAlertCount: lowStockCount + outOfStockCount,
    items,
  };
  localStorage.setItem(SUMMARY_CACHE_KEY, JSON.stringify(summary));
  return summary;
}

export async function fetchBellNotificationsFromSupabase(): Promise<BellNotification[]> {
  if (!supabase) return getBellNotifications();
  const { data, error } = await supabase
    .from('notifications')
    .select('id, product_id, variant_id, product_name, variant_label, supplier_name, supplier_phone, remaining_qty, state, created_at')
    .is('cleared_at', null)
    .eq('is_test', false)
    .order('created_at', { ascending: false });

  if (error || !Array.isArray(data)) {
    if (error) console.warn('[alertsService] notifications fetch failed:', error.message);
    return getBellNotifications();
  }

  const mapped: BellNotification[] = data.map((n) => ({
    id: String(n.id),
    key: `${n.product_id}::${n.variant_id}`,
    productName: String(n.product_name || ''),
    variantLabel: String(n.variant_label || ''),
    remainingQty: Number(n.remaining_qty || 0),
    supplierName: String(n.supplier_name || 'Unassigned'),
    supplierPhone: String(n.supplier_phone || ''),
    status: String(n.state || 'Low Stock') as 'Low Stock' | 'Out of Stock',
    createdAt: String(n.created_at || ''),
  }));

  localStorage.setItem(BELL_KEY, JSON.stringify(mapped));
  return mapped;
}

export function getAlertSummary(): AlertSummary {
  try {
    const cached = localStorage.getItem(SUMMARY_CACHE_KEY);
    if (cached) return JSON.parse(cached) as AlertSummary;
  } catch {
    // ignore cache error
  }
  const threshold = getStoreSettings().receipt.lowStockThreshold;
  const products = getProducts();
  const suppliers = getSuppliers();
  const items: AlertVariantItem[] = [];
  let lowStockCount = 0;
  let outOfStockCount = 0;

  for (const p of products) {
    const sup = suppliers.find((s) => s.id === p.supplierId);
    for (const v of p.variants) {
      const stock = Number(v.stock || 0);
      const status = getStockStatus(stock, threshold);
      if (status === 'Low Stock' || status === 'Out of Stock') {
        if (status === 'Low Stock') lowStockCount += 1;
        else outOfStockCount += 1;

        items.push({
          productId: p.id,
          variantId: v.id,
          productName: p.name,
          variantLabel: v.label,
          sku: v.sku,
          stock,
          status,
          supplierId: sup?.id || '',
          supplierName: sup?.name || 'Unassigned',
          supplierPhone: sup?.phone || '—',
          supplierCourier: sup?.inboundCourier || 'J&T Express',
        });
      }
    }
  }

  return {
    threshold,
    lowStockCount,
    outOfStockCount,
    totalAlertCount: lowStockCount + outOfStockCount,
    items,
  };
}

export function getBellNotifications(): BellNotification[] {
  const summary = getAlertSummary();
  let prevStates: Record<string, string> = {};
  let storedNotifs: BellNotification[] = [];

  try {
    prevStates = JSON.parse(localStorage.getItem(CROSSINGS_KEY) || '{}');
    storedNotifs = JSON.parse(localStorage.getItem(BELL_KEY) || '[]');
  } catch {
    prevStates = {};
    storedNotifs = [];
  }

  const nextStates: Record<string, string> = {};
  const newNotifs: BellNotification[] = [];

  // Track all variants to detect crossings
  const alertMap = new Map(summary.items.map((i) => [`${i.productId}::${i.variantId}`, i]));
  for (const p of getProducts()) {
    for (const v of p.variants) {
      const key = `${p.id}::${v.id}`;
      const alertItem = alertMap.get(key);
      const currentStatus = alertItem ? alertItem.status : 'In Stock';
      nextStates[key] = currentStatus;

      const prevStatus = prevStates[key] || 'In Stock';
      // Create ONE notification when crossing from In Stock into Low Stock or Out of Stock
      if (prevStatus === 'In Stock' && currentStatus !== 'In Stock' && alertItem) {
        newNotifs.push({
          id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          key,
          productName: alertItem.productName,
          variantLabel: alertItem.variantLabel,
          remainingQty: alertItem.stock,
          supplierName: alertItem.supplierName,
          status: alertItem.status,
          createdAt: new Date().toISOString(),
        });
      }
    }
  }

  // Keep only active alerts in the bell list, updating remainingQty/status
  const activeKeys = new Set(alertMap.keys());
  const merged = [...newNotifs, ...storedNotifs]
    .filter((n) => activeKeys.has(n.key))
    .map((n) => {
      const current = alertMap.get(n.key);
      return current
        ? { ...n, remainingQty: current.stock, status: current.status, supplierName: current.supplierName }
        : n;
    });

  // Deduplicate by key
  const seen = new Set<string>();
  const deduped = merged.filter((n) => {
    if (seen.has(n.key)) return false;
    seen.add(n.key);
    return true;
  });

  localStorage.setItem(CROSSINGS_KEY, JSON.stringify(nextStates));
  localStorage.setItem(BELL_KEY, JSON.stringify(deduped));
  return deduped;
}
