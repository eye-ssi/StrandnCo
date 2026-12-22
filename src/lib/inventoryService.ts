import { getProducts, saveAllProducts } from './productService';
import { logActivity } from './activityService';
import { supabase } from './supabase';

export type StockStatus = 'Out of Stock' | 'Low Stock' | 'In Stock';

export const INBOUND_COURIERS = ['J&T Express', 'LBC Express', 'Ninja Van'] as const;
export type InboundCourier = (typeof INBOUND_COURIERS)[number];

export interface Supplier {
  id: string;
  name: string;
  contactPerson: string;
  phone: string;
  email: string;
  address: string;
  province?: string;
  city?: string;
  barangay?: string;
  street?: string;
  zip?: string;
  inboundCourier: InboundCourier;
  linkedBrands: string;
}

export function normalizePhPhone(raw: string): string {
  const stripped = String(raw || '').replace(/[\s-]/g, '');
  if (stripped.startsWith('+63')) {
    return '0' + stripped.slice(3);
  }
  return stripped;
}

export function isValidPhPhone(raw: string): boolean {
  return /^09\d{9}$/.test(normalizePhPhone(raw));
}

export function isValidEmail(raw: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(raw || '').trim());
}

export interface StockOrderItem {
  id?: string;
  productId: string;
  productName: string;
  variantId: string;
  variantLabel: string;
  sku: string;
  qty: number;
  receivedQty?: number;
  unitCost: number;
}

export type StockOrderStatus = 'Draft' | 'Ordered' | 'Delayed' | 'Received' | 'Cancelled';

export interface StockOrderHistoryEntry {
  id: string;
  action: 'created' | 'received' | 'cancelled';
  actorEmail: string;
  actorRole: string;
  note: string;
  createdAt: string;
}

export interface StockOrder {
  id: string;
  supplierId: string;
  supplierName: string;
  courier: string;
  trackingNumber?: string;
  dateOrdered: string;
  expectedArrival: string;
  notes: string;
  items: StockOrderItem[];
  status: StockOrderStatus;
  createdBy?: string;
  createdByRole?: string;
  receivedBy?: string;
  receivedByRole?: string;
  receivedAt?: string;
  cancelReason?: string;
  cancelledAt?: string;
  cancelledBy?: string;
  cancelledByRole?: string;
  history?: StockOrderHistoryEntry[];
}

export function getDisplayStockOrderStatus(po: StockOrder): StockOrderStatus {
  if (po.status === 'Ordered' && po.expectedArrival) {
    const today = new Date().toISOString().split('T')[0];
    if (po.expectedArrival < today) return 'Delayed';
  }
  return po.status;
}

export interface StockReceivedLog {
  id: string;
  dateReceived: string;
  productName: string;
  size: string;
  sku: string;
  supplierName: string;
  courier: string;
  trackingNumber: string;
  qtyReceived: number;
  referencePoId: string;
}

const SUPPLIERS_KEY = 'strand_suppliers';
const STOCK_ORDERS_KEY = 'strand_stock_orders';
const STOCK_RECEIVED_KEY = 'strand_stock_received';

const DEFAULT_SUPPLIERS: Supplier[] = [
  {
    id: 'sup-1',
    name: 'JACOH Botanicals Supply',
    contactPerson: 'Elena Cruz',
    phone: '09171112233',
    email: 'orders@jacohbotanicals.ph',
    address: 'Makati City, Metro Manila',
    inboundCourier: 'J&T Express',
    linkedBrands: 'Argila Amazonia, Kerafill',
  },
  {
    id: 'sup-2',
    name: 'Pure Essentials PH',
    contactPerson: 'Marco Santos',
    phone: '09182223344',
    email: 'supply@pureessentials.ph',
    address: 'Quezon City, Metro Manila',
    inboundCourier: 'LBC Express',
    linkedBrands: 'American Crew, Brazilian Blowout',
  },
  {
    id: 'sup-3',
    name: 'Manila Hair Tools & Packaging',
    contactPerson: 'Carlo Reyes',
    phone: '09193334455',
    email: 'sales@manilahairtools.ph',
    address: 'Pasig City, Metro Manila',
    inboundCourier: 'Ninja Van',
    linkedBrands: 'BaByliss, Denman, Dyson',
  },
];

export function getStockStatus(stock: number, lowStockThreshold: number): StockStatus {
  if (stock <= 0) return 'Out of Stock';
  if (stock <= lowStockThreshold) return 'Low Stock';
  return 'In Stock';
}

export function getSuppliers(): Supplier[] {
  try {
    const raw = localStorage.getItem(SUPPLIERS_KEY);
    if (!raw) {
      if (supabase) return [];
      localStorage.setItem(SUPPLIERS_KEY, JSON.stringify(DEFAULT_SUPPLIERS));
      return DEFAULT_SUPPLIERS;
    }
    return JSON.parse(raw) as Supplier[];
  } catch {
    return supabase ? [] : DEFAULT_SUPPLIERS;
  }
}

export function addSupplier(supplier: Omit<Supplier, 'id'>): Supplier[] {
  const list = getSuppliers();
  const newSup: Supplier = {
    id: `sup-${Date.now()}`,
    ...supplier,
  };
  const updated = [...list, newSup];
  localStorage.setItem(SUPPLIERS_KEY, JSON.stringify(updated));
  return updated;
}

export function updateSupplier(id: string, updates: Omit<Supplier, 'id'>): Supplier[] {
  const list = getSuppliers();
  const updated = list.map((s) => (s.id === id ? { id, ...updates } : s));
  localStorage.setItem(SUPPLIERS_KEY, JSON.stringify(updated));
  return updated;
}

function mapSupabaseSupplier(row: Record<string, unknown>): Supplier {
  return {
    id: String(row.id || ''),
    name: String(row.name || ''),
    contactPerson: String(row.contact_person || ''),
    phone: String(row.phone || ''),
    email: String(row.email || ''),
    address: String(row.address || ''),
    province: String(row.province || ''),
    city: String(row.city || ''),
    barangay: String(row.barangay || ''),
    street: String(row.street || ''),
    zip: String(row.zip || ''),
    inboundCourier: String(row.inbound_courier || 'J&T Express') as InboundCourier,
    linkedBrands: String(row.linked_brands || ''),
  };
}

export async function syncSuppliersFromSupabase(): Promise<Supplier[]> {
  try {
    if (typeof fetch === 'function') {
      const res = await fetch('/api/orders-sync?resource=suppliers');
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json?.suppliers)) {
          const mapped = json.suppliers.map((row: Record<string, unknown>) =>
            mapSupabaseSupplier(row)
          );
          localStorage.setItem(SUPPLIERS_KEY, JSON.stringify(mapped));
          return mapped;
        }
      }
    }
  } catch {
    // Fall back to direct Supabase query
  }

  if (!supabase) return getSuppliers();
  const { data, error } = await supabase
    .from('suppliers')
    .select('id, name, contact_person, phone, email, address, province, city, barangay, street, zip, inbound_courier, linked_brands, is_test')
    .eq('is_test', false)
    .order('name');

  if (error || !Array.isArray(data)) {
    if (error) console.warn('[inventoryService] Supabase suppliers fetch failed:', error.message);
    return getSuppliers();
  }

  const mapped = data.map((row) => mapSupabaseSupplier(row as Record<string, unknown>));
  localStorage.setItem(SUPPLIERS_KEY, JSON.stringify(mapped));
  return mapped;
}

export async function saveSupplierToSupabase(
  input: Omit<Supplier, 'id'>,
  existingId?: string
): Promise<{ ok: true; suppliers: Supplier[]; saved: Supplier } | { ok: false; error: string }> {
  const cleanPhone = normalizePhPhone(input.phone);
  if (!input.name.trim()) return { ok: false, error: 'Supplier name is required.' };
  if (!input.contactPerson.trim()) return { ok: false, error: 'Contact person is required.' };
  if (!isValidPhPhone(cleanPhone)) {
    return { ok: false, error: 'Phone number must be 11 digits starting with 09 (or +639).' };
  }
  if (!isValidEmail(input.email)) return { ok: false, error: 'Please enter a valid email address.' };
  if (!input.province?.trim() || !input.city?.trim() || !input.barangay?.trim() || !input.street?.trim()) {
    return { ok: false, error: 'Complete address (province, city, barangay, and street) is required.' };
  }
  if (!INBOUND_COURIERS.includes(input.inboundCourier)) {
    return { ok: false, error: 'Please select an allowed courier.' };
  }

  const normalizedInput: Omit<Supplier, 'id'> = {
    ...input,
    name: input.name.trim(),
    contactPerson: input.contactPerson.trim(),
    phone: cleanPhone,
    email: input.email.trim(),
    province: input.province.trim(),
    city: input.city.trim(),
    barangay: input.barangay.trim(),
    street: input.street.trim(),
    zip: (input.zip || '').trim(),
    linkedBrands: input.linkedBrands.trim(),
  };

  if (!supabase) {
    const updated = existingId
      ? updateSupplier(existingId, normalizedInput)
      : addSupplier(normalizedInput);
    const saved = existingId
      ? updated.find((s) => s.id === existingId)!
      : updated[updated.length - 1];
    return { ok: true, suppliers: updated, saved };
  }

  const token = localStorage.getItem('strand_portal_token') || '';
  if (!token) {
    return { ok: false, error: 'Please sign out and sign back in to save suppliers.' };
  }

  const { data, error } = await supabase.rpc('upsert_supplier', {
    p_token: token,
    p_id: existingId || null,
    p_name: normalizedInput.name,
    p_contact_person: normalizedInput.contactPerson,
    p_phone: normalizedInput.phone,
    p_email: normalizedInput.email,
    p_province: normalizedInput.province,
    p_city: normalizedInput.city,
    p_barangay: normalizedInput.barangay,
    p_street: normalizedInput.street,
    p_zip: normalizedInput.zip || '',
    p_inbound_courier: normalizedInput.inboundCourier,
    p_linked_brands: normalizedInput.linkedBrands,
    p_is_test: false,
  });

  if (error || !data) {
    console.error('[inventoryService] upsert_supplier failed:', error);
    const msg = error?.message || '';
    if (msg.toLowerCase().includes('only the store owner')) {
      return { ok: false, error: 'Only the store owner can add or edit suppliers.' };
    }
    if (msg.toLowerCase().includes('portal login required')) {
      return { ok: false, error: 'Your session expired. Please sign out and sign in again.' };
    }
    return { ok: false, error: 'Could not save supplier. Please check all fields and try again.' };
  }

  const saved = mapSupabaseSupplier(data as Record<string, unknown>);
  const suppliers = await syncSuppliersFromSupabase();
  return { ok: true, suppliers, saved };
}

export function getStockOrders(): StockOrder[] {
  try {
    const raw = localStorage.getItem(STOCK_ORDERS_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as StockOrder[];
  } catch {
    return [];
  }
}

export function getStockReceivedLogs(): StockReceivedLog[] {
  try {
    const raw = localStorage.getItem(STOCK_RECEIVED_KEY);
    if (!raw) return [];
    return JSON.parse(raw) as StockReceivedLog[];
  } catch {
    return [];
  }
}

export async function fetchStockOrdersFromSupabase(): Promise<StockOrder[]> {
  if (!supabase) return getStockOrders();
  const { data: ordersData, error: ordersErr } = await supabase
    .from('stock_orders')
    .select('id, supplier_id, supplier_name, courier, tracking_number, date_ordered, expected_arrival, notes, status, created_by, created_by_role, received_by, received_by_role, received_at, cancel_reason, cancelled_at, cancelled_by, cancelled_by_role, created_at')
    .eq('is_test', false)
    .order('created_at', { ascending: false });

  if (ordersErr || !Array.isArray(ordersData)) {
    if (ordersErr) console.warn('[inventoryService] stock_orders fetch failed:', ordersErr.message);
    return getStockOrders();
  }

  const orderIds = ordersData.map((o) => String(o.id));
  let itemsByOrder = new Map<string, StockOrderItem[]>();
  let historyByOrder = new Map<string, StockOrderHistoryEntry[]>();

  if (orderIds.length > 0) {
    const [itemsRes, histRes] = await Promise.all([
      supabase
        .from('stock_order_items')
        .select('id, stock_order_id, product_id, product_name, variant_id, variant_label, sku, ordered_qty, received_qty, unit_cost')
        .in('stock_order_id', orderIds),
      supabase
        .from('stock_order_history')
        .select('id, stock_order_id, action, actor_email, actor_role, note, created_at')
        .in('stock_order_id', orderIds)
        .order('created_at', { ascending: true }),
    ]);

    if (!itemsRes.error && Array.isArray(itemsRes.data)) {
      for (const row of itemsRes.data) {
        const oid = String(row.stock_order_id);
        const list = itemsByOrder.get(oid) || [];
        list.push({
          id: String(row.id),
          productId: String(row.product_id),
          productName: String(row.product_name),
          variantId: String(row.variant_id),
          variantLabel: String(row.variant_label || ''),
          sku: String(row.sku || ''),
          qty: Number(row.ordered_qty || 0),
          receivedQty: Number(row.received_qty || 0),
          unitCost: Number(row.unit_cost || 0),
        });
        itemsByOrder.set(oid, list);
      }
    }

    if (!histRes.error && Array.isArray(histRes.data)) {
      for (const row of histRes.data) {
        const oid = String(row.stock_order_id);
        const list = historyByOrder.get(oid) || [];
        list.push({
          id: String(row.id),
          action: row.action as StockOrderHistoryEntry['action'],
          actorEmail: String(row.actor_email || ''),
          actorRole: String(row.actor_role || ''),
          note: String(row.note || ''),
          createdAt: String(row.created_at || ''),
        });
        historyByOrder.set(oid, list);
      }
    }
  }

  const mapped: StockOrder[] = ordersData.map((o) => ({
    id: String(o.id),
    supplierId: String(o.supplier_id),
    supplierName: String(o.supplier_name),
    courier: String(o.courier),
    trackingNumber: String(o.tracking_number || ''),
    dateOrdered: String(o.date_ordered || ''),
    expectedArrival: String(o.expected_arrival || ''),
    notes: String(o.notes || ''),
    status: o.status as StockOrderStatus,
    createdBy: String(o.created_by || ''),
    createdByRole: String(o.created_by_role || ''),
    receivedBy: String(o.received_by || ''),
    receivedByRole: String(o.received_by_role || ''),
    receivedAt: o.received_at ? String(o.received_at) : undefined,
    cancelReason: String(o.cancel_reason || ''),
    cancelledAt: o.cancelled_at ? String(o.cancelled_at) : undefined,
    cancelledBy: String(o.cancelled_by || ''),
    cancelledByRole: String(o.cancelled_by_role || ''),
    items: itemsByOrder.get(String(o.id)) || [],
    history: historyByOrder.get(String(o.id)) || [],
  }));

  localStorage.setItem(STOCK_ORDERS_KEY, JSON.stringify(mapped));
  return mapped;
}

export async function fetchStockReceivedFromSupabase(): Promise<StockReceivedLog[]> {
  if (!supabase) return getStockReceivedLogs();
  const { data, error } = await supabase
    .from('stock_received')
    .select('id, date_received, product_name, variant_label, sku, supplier_name, courier, tracking_number, qty_received, stock_order_id')
    .eq('is_test', false)
    .order('date_received', { ascending: false });

  if (error || !Array.isArray(data)) {
    if (error) console.warn('[inventoryService] stock_received fetch failed:', error.message);
    return getStockReceivedLogs();
  }

  const mapped: StockReceivedLog[] = data.map((r) => ({
    id: String(r.id),
    dateReceived: String(r.date_received || '').split('T')[0],
    productName: String(r.product_name || ''),
    size: String(r.variant_label || ''),
    sku: String(r.sku || ''),
    supplierName: String(r.supplier_name || ''),
    courier: String(r.courier || ''),
    trackingNumber: String(r.tracking_number || 'N/A'),
    qtyReceived: Number(r.qty_received || 0),
    referencePoId: String(r.stock_order_id || ''),
  }));

  localStorage.setItem(STOCK_RECEIVED_KEY, JSON.stringify(mapped));
  return mapped;
}

export async function createStockOrderRpc(input: {
  supplierId: string;
  courier: string;
  dateOrdered: string;
  expectedArrival: string;
  status: 'Draft' | 'Ordered' | 'Received now';
  notes: string;
  trackingNumber?: string;
  items: Array<{ productId: string; variantId: string; qty: number; unitCost: number }>;
}): Promise<{ ok: true; orderId: string } | { ok: false; error: string }> {
  if (!supabase) return { ok: false, error: 'Database connection is not configured.' };
  const token = localStorage.getItem('strand_portal_token') || '';
  if (!token) return { ok: false, error: 'Please sign out and sign in again to create stock orders.' };

  if (!input.supplierId) return { ok: false, error: 'Supplier is required.' };
  if (!input.dateOrdered || !input.expectedArrival || input.expectedArrival < input.dateOrdered) {
    return { ok: false, error: 'Expected arrival cannot be earlier than the date ordered.' };
  }
  if (input.items.length === 0) {
    return { ok: false, error: 'Please enter a quantity for at least one item.' };
  }
  for (const it of input.items) {
    if (!it.unitCost || it.unitCost <= 0) {
      return { ok: false, error: 'Unit cost is required and must be above 0.' };
    }
    if (!it.qty || it.qty <= 0) {
      return { ok: false, error: 'Quantity must be above 0.' };
    }
  }

  const initialStatus = input.status === 'Received now' ? 'Ordered' : input.status;
  const { data, error } = await supabase.rpc('create_stock_order', {
    p_token: token,
    p_supplier_id: input.supplierId,
    p_courier: input.courier,
    p_date_ordered: input.dateOrdered,
    p_expected_arrival: input.expectedArrival,
    p_status: initialStatus,
    p_notes: input.notes || '',
    p_items: input.items.map((it) => ({
      product_id: it.productId,
      variant_id: it.variantId,
      qty: it.qty,
      unit_cost: it.unitCost,
    })),
    p_is_test: false,
  });

  if (error || !data?.id) {
    console.error('[inventoryService] create_stock_order failed:', error);
    const msg = error?.message || '';
    if (msg.toLowerCase().includes('valid supplier')) {
      return { ok: false, error: 'Please add and select a real supplier in the Suppliers tab first.' };
    }
    if (msg.toLowerCase().includes('only the store owner')) {
      return { ok: false, error: 'Only the store owner can create stock orders.' };
    }
    if (msg.toLowerCase().includes('portal login required')) {
      return { ok: false, error: 'Your session expired. Please sign out and sign in again.' };
    }
    return { ok: false, error: 'Could not create stock order. Please check all fields and try again.' };
  }

  const orderId = String(data.id);
  if (input.status === 'Received now') {
    const recRes = await receiveStockOrderRpc(orderId, input.trackingNumber || '');
    if ('error' in recRes) {
      return { ok: false, error: recRes.error };
    }
  }

  logActivity({
    module: 'Inventory',
    action: `Created stock order ${orderId}`,
    result: 'Success',
  });
  return { ok: true, orderId };
}

export async function receiveStockOrderRpc(
  orderId: string,
  trackingNumber = ''
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!supabase) return { ok: false, error: 'Database connection is not configured.' };
  const token = localStorage.getItem('strand_portal_token') || '';
  if (!token) return { ok: false, error: 'Please sign out and sign in again to receive stock orders.' };

  const { error } = await supabase.rpc('receive_stock_order', {
    p_token: token,
    p_order_id: orderId,
    p_tracking_number: trackingNumber.trim(),
  });

  if (error) {
    console.error('[inventoryService] receive_stock_order failed:', error);
    return { ok: false, error: 'Could not receive this stock order. Only Ordered orders with valid costs can be received.' };
  }

  logActivity({
    module: 'Inventory',
    action: `Received stock order ${orderId}`,
    result: 'Success',
  });
  return { ok: true };
}

export async function cancelStockOrderRpc(
  orderId: string,
  reason: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!supabase) return { ok: false, error: 'Database connection is not configured.' };
  const token = localStorage.getItem('strand_portal_token') || '';
  if (!token) return { ok: false, error: 'Please sign out and sign in again to cancel stock orders.' };
  if (!reason.trim()) return { ok: false, error: 'Cancellation reason is required.' };

  const { error } = await supabase.rpc('cancel_stock_order', {
    p_token: token,
    p_order_id: orderId,
    p_reason: reason.trim(),
  });

  if (error) {
    console.error('[inventoryService] cancel_stock_order failed:', error);
    return { ok: false, error: 'Could not cancel this stock order.' };
  }

  logActivity({
    module: 'Inventory',
    action: `Cancelled stock order ${orderId}`,
    result: 'Success',
  });
  return { ok: true };
}
