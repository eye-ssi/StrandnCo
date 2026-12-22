import { mockCustomers, mockOrders } from './mockData';
import { logActivity } from './activityService';
import { supabase, isSupabaseConfigured } from './supabase';

export type CustomerType = 'Registered' | 'Walk-in';
export type CustomerStatus = 'Active' | 'Inactive';

export interface ManagedCustomer {
  id: string;
  name: string;
  email: string;
  phone: string;
  location: string;
  type: CustomerType;
  status: CustomerStatus;
  ordersCount: number;
  totalSpent: number;
  lastOrderDate: string;
}

export interface PurchaseHistoryItem {
  id: string;
  date: string;
  channel: 'Online Order' | 'Walk-in Sale';
  itemsSummary: string;
  total: number;
  status: string;
}

const REGISTERED_KEY = 'strand_customers';
const WALKIN_KEY = 'strand_walkin_customers';
const ORDERS_KEY = 'strand_orders';
const SALES_KEY = 'strand_sales';

interface StoredWalkIn {
  id: string;
  name: string;
  phone: string;
  email?: string;
  address?: string;
  createdAt: string;
}

function getStoredOrders(): any[] {
  try {
    const raw = localStorage.getItem(ORDERS_KEY);
    return raw ? JSON.parse(raw) : mockOrders;
  } catch {
    return mockOrders;
  }
}

function getStoredSales(): any[] {
  try {
    const raw = localStorage.getItem(SALES_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function getWalkInCustomers(): StoredWalkIn[] {
  try {
    const raw = localStorage.getItem(WALKIN_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function addWalkInCustomer(input: {
  name: string;
  phone: string;
  email?: string;
  address?: string;
}): StoredWalkIn {
  const list = getWalkInCustomers();
  const created: StoredWalkIn = {
    id: `walkin-${Date.now()}`,
    name: input.name.trim(),
    phone: input.phone.trim(),
    email: input.email?.trim() || '',
    address: input.address?.trim() || '',
    createdAt: new Date().toISOString(),
  };
  localStorage.setItem(WALKIN_KEY, JSON.stringify([created, ...list]));
  logActivity({
    module: 'Customer',
    action: `Added walk-in customer ${created.name}`,
    result: 'Success',
  });
  return created;
}

export function getCustomers(): ManagedCustomer[] {
  const orders = getStoredOrders();
  const sales = getStoredSales();

  let registeredRaw: any[] = [];
  try {
    const raw = localStorage.getItem(REGISTERED_KEY);
    registeredRaw = raw ? JSON.parse(raw) : [];
  } catch {
    registeredRaw = [];
  }

  // Merge mockCustomers + registeredRaw (dedupe by email)
  const seenEmails = new Set<string>();
  const registeredList: Array<{
    id: string;
    name: string;
    email: string;
    phone: string;
    location: string;
  }> = [];

  for (const c of [...registeredRaw, ...mockCustomers]) {
    const emailKey = (c.email || '').toLowerCase();
    if (emailKey && seenEmails.has(emailKey)) continue;
    if (emailKey) seenEmails.add(emailKey);
    registeredList.push({
      id: c.id,
      name: c.name,
      email: c.email || '',
      phone: c.phone || '',
      location: c.city ? `${c.address ? c.address + ', ' : ''}${c.city}` : c.address || '—',
    });
  }

  const walkIns = getWalkInCustomers().map((w) => ({
    id: w.id,
    name: w.name,
    email: w.email || '',
    phone: w.phone,
    location: w.address || 'Walk-in',
    type: 'Walk-in' as CustomerType,
  }));

  const combined = [
    ...registeredList.map((r) => ({ ...r, type: 'Registered' as CustomerType })),
    ...walkIns,
  ];

  return combined.map((c) => {
    const deliveredOrders = orders.filter(
      (o) =>
        o.status?.toLowerCase() === 'delivered' &&
        (o.customerId === c.id ||
          (o.customerName && o.customerName.toLowerCase() === c.name.toLowerCase()))
    );

    const completedSales = sales.filter(
      (s) =>
        s.status === 'Completed' &&
        (s.customerId === c.id ||
          (s.customerName && s.customerName.toLowerCase() === c.name.toLowerCase()))
    );

    const allCompleted = [
      ...deliveredOrders.map((o) => ({
        total: Number(o.total || 0),
        date: o.createdAt || o.date || '',
      })),
      ...completedSales.map((s) => ({
        total: Number(s.total || 0),
        date: s.createdAt || s.date || '',
      })),
    ];

    const ordersCount = allCompleted.length;
    const totalSpent = allCompleted.reduce((sum, x) => sum + x.total, 0);
    const sortedDates = allCompleted
      .map((x) => x.date)
      .filter(Boolean)
      .sort((a, b) => new Date(b).getTime() - new Date(a).getTime());

    return {
      id: c.id,
      name: c.name,
      email: c.email,
      phone: c.phone,
      location: c.location,
      type: c.type,
      status: 'Active' as CustomerStatus,
      ordersCount,
      totalSpent,
      lastOrderDate: sortedDates[0] ? sortedDates[0].split('T')[0] : '—',
    };
  });
}

export function getCustomerPurchaseHistory(customer: ManagedCustomer): PurchaseHistoryItem[] {
  const orders = getStoredOrders().filter(
    (o) =>
      o.customerId === customer.id ||
      (o.customerName && o.customerName.toLowerCase() === customer.name.toLowerCase())
  );

  const sales = getStoredSales().filter(
    (s) =>
      s.customerId === customer.id ||
      (s.customerName && s.customerName.toLowerCase() === customer.name.toLowerCase())
  );

  const history: PurchaseHistoryItem[] = [
    ...orders.map((o) => ({
      id: o.id,
      date: (o.createdAt || o.date || '').split('T')[0],
      channel: 'Online Order' as const,
      itemsSummary: Array.isArray(o.items)
        ? o.items.map((i: any) => `${i.productName} (${i.qty})`).join(', ')
        : '—',
      total: Number(o.total || 0),
      status: o.status || 'pending',
    })),
    ...sales.map((s) => ({
      id: s.id,
      date: (s.createdAt || s.date || '').split('T')[0],
      channel: 'Walk-in Sale' as const,
      itemsSummary: Array.isArray(s.items)
        ? s.items.map((i: any) => `${i.productName} (${i.qty})`).join(', ')
        : '—',
      total: Number(s.total || 0),
      status: s.status || 'Completed',
    })),
  ];

  return history.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
}

export async function syncCustomersFromSupabase(): Promise<ManagedCustomer[]> {
  try {
    let remoteRows: any[] = [];
    if (typeof fetch === 'function') {
      const res = await fetch('/api/customer-sync');
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json?.customers)) {
          remoteRows = json.customers;
        }
      }
    }

    if (remoteRows.length === 0 && isSupabaseConfigured && supabase) {
      const { data } = await supabase
        .from('customers')
        .select('id, name, email, phone, address, city, postal_code, created_at')
        .order('created_at', { ascending: false })
        .limit(500);
      if (Array.isArray(data)) {
        remoteRows = data;
      }
    }

    if (remoteRows.length > 0) {
      let existingLocal: any[] = [];
      try {
        const raw = localStorage.getItem(REGISTERED_KEY);
        existingLocal = raw ? JSON.parse(raw) : [];
      } catch {
        existingLocal = [];
      }

      const localByEmail = new Map<string, any>();
      for (const c of existingLocal) {
        const key = String(c.email || c.id || '').trim().toLowerCase();
        if (key) localByEmail.set(key, c);
      }

      // Put Supabase remote rows first (already ordered newest-first) so new signups appear at the top
      const ordered = new Map<string, any>();
      for (const r of remoteRows) {
        const key = String(r.email || r.id || '').trim().toLowerCase();
        if (!key) continue;
        const prev = localByEmail.get(key) || {};
        ordered.set(key, {
          ...prev,
          id: r.id || prev.id,
          name: r.name || prev.name || '',
          email: r.email || prev.email || '',
          phone: r.phone || prev.phone || '',
          address: r.address || prev.address || '',
          city: r.city || prev.city || '',
          postalCode: r.postal_code || prev.postalCode || '',
        });
      }
      for (const [key, prev] of localByEmail.entries()) {
        if (!ordered.has(key)) {
          ordered.set(key, prev);
        }
      }

      localStorage.setItem(REGISTERED_KEY, JSON.stringify(Array.from(ordered.values())));
    }
  } catch {
    // Keep local fallback when offline
  }
  return getCustomers();
}
