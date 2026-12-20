import { getProducts } from './productService';
import { getOnlineOrders, getRefunds, ManagedOrder } from './orderService';
import { getWalkInSales } from './salesService';
import { getBatchDeductions } from './batchService';

export function toManilaDateStr(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila' }).format(d);
}

export function getPeriodDateRange(period: 'Today' | 'Week' | 'Month'): {
  fromDate: string;
  toDate: string;
} {
  const now = new Date();
  const toDate = toManilaDateStr(now);
  if (period === 'Today') return { fromDate: toDate, toDate };
  if (period === 'Week') {
    const weekAgo = new Date(now.getTime() - 6 * 86400000);
    return { fromDate: toManilaDateStr(weekAgo), toDate };
  }
  // Month: 1st of current calendar month in Asia/Manila up to today
  return { fromDate: `${toDate.slice(0, 7)}-01`, toDate };
}

export type BreakdownType =
  | 'Date'
  | 'Product'
  | 'Category'
  | 'Payment method'
  | 'Channel'
  | 'Courier'
  | 'Size/Package';

export interface BreakdownRow {
  group: string;
  unitsSold: number;
  revenue: number;
  grossProfit: number;
}

export interface StaffPerformanceRow {
  staff: string;
  salesCount: number;
  revenue: number;
}

export interface SalesAnalyticsResult {
  grossRevenue: number;
  approvedRefunds: number;
  revenue: number;
  grossProfit: number;
  completedOrders: number;
  avgSale: number;
  unitsSold: number;
  noCostDataCount: number;
  breakdown: BreakdownRow[];
  topProducts: Array<{ name: string; units: number; revenue: number }>;
  staffPerformance: StaffPerformanceRow[];
}

export function computeSalesAnalytics(
  fromDate: string,
  toDate: string,
  breakdownBy: BreakdownType,
  externalOrders?: ManagedOrder[]
): SalesAnalyticsResult {
  const products = getProducts();
  const deductions = getBatchDeductions();

  const isInRange = (iso: string) => {
    const d = toManilaDateStr(iso);
    if (!d) return false;
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    return true;
  };

  const mergedOrderMap = new Map<string, ManagedOrder>();
  for (const o of getOnlineOrders()) {
    mergedOrderMap.set(o.id, o);
  }
  if (Array.isArray(externalOrders)) {
    for (const o of externalOrders) {
      if (!mergedOrderMap.has(o.id)) {
        mergedOrderMap.set(o.id, o);
      }
    }
  }

  const onlineOrders = Array.from(mergedOrderMap.values()).filter(
    (o) => (o.status === 'Delivered' || o.status === 'Refunded') && isInRange(o.createdAt)
  );

  const walkInSales = getWalkInSales().filter(
    (s) =>
      (s.status === 'Delivered' || s.status === 'Completed' || s.status === 'Refunded') &&
      isInRange(s.createdAt)
  );

  const approvedRefunds = getRefunds()
    .filter((r) => r.status === 'Approved' && r.decidedAt && isInRange(r.decidedAt))
    .reduce((sum, r) => sum + Number(r.amount || 0), 0);

  let grossRevenue = 0;
  let totalCost = 0;
  let unitsSold = 0;
  let noCostDataCount = 0;

  const groupMap: Record<string, BreakdownRow> = {};
  const productMap: Record<string, { name: string; units: number; revenue: number }> = {};
  const staffMap: Record<string, StaffPerformanceRow> = {};

  const addToGroup = (group: string, qty: number, itemRev: number, itemProfit: number) => {
    if (!groupMap[group]) {
      groupMap[group] = { group, unitsSold: 0, revenue: 0, grossProfit: 0 };
    }
    groupMap[group].unitsSold += qty;
    groupMap[group].revenue += itemRev;
    groupMap[group].grossProfit += itemProfit;
  };

  const getTxCost = (txId: string, productId: string, qty: number): number => {
    const txDeductions = deductions.filter(
      (d) => d.orderId === txId && d.productId === productId
    );
    if (txDeductions.length > 0) {
      return txDeductions.reduce((s, d) => s + d.qty * Number(d.unitCost || 0), 0);
    }
    const prod = products.find((p) => p.id === productId);
    const fallbackCost = Number(prod?.costPrice || 0);
    if (fallbackCost === 0) noCostDataCount += 1;
    return fallbackCost * qty;
  };

  for (const o of onlineOrders) {
    grossRevenue += Number(o.total || 0);
    const dateKey = toManilaDateStr(o.createdAt);
    for (const item of o.items) {
      const prod = products.find((p) => p.id === item.productId);
      const qty = Number(item.qty || 0);
      const itemRev = Number(item.price || 0) * qty;
      const itemCost = getTxCost(o.id, item.productId, qty);
      const itemProfit = itemRev - itemCost;

      totalCost += itemCost;
      unitsSold += qty;

      let groupKey = dateKey;
      if (breakdownBy === 'Product') groupKey = item.productName;
      else if (breakdownBy === 'Category') groupKey = prod?.category || 'Other';
      else if (breakdownBy === 'Payment method') groupKey = o.paymentMethod || 'GCash';
      else if (breakdownBy === 'Channel') groupKey = 'Online';
      else if (breakdownBy === 'Courier') groupKey = o.courier || 'Unassigned';
      else if (breakdownBy === 'Size/Package') groupKey = item.variant || 'Standard';

      addToGroup(groupKey, qty, itemRev, itemProfit);

      if (!productMap[item.productId]) {
        productMap[item.productId] = { name: item.productName, units: 0, revenue: 0 };
      }
      productMap[item.productId].units += qty;
      productMap[item.productId].revenue += itemRev;
    }
  }

  for (const s of walkInSales) {
    grossRevenue += Number(s.total || 0);
    const dateKey = toManilaDateStr(s.createdAt);

    const staffName = s.recordedBy || 'Staff';
    if (!staffMap[staffName]) {
      staffMap[staffName] = { staff: staffName, salesCount: 0, revenue: 0 };
    }
    staffMap[staffName].salesCount += 1;
    staffMap[staffName].revenue += Number(s.total || 0);

    for (const item of s.items) {
      const prod = products.find((p) => p.id === item.productId);
      const qty = Number(item.qty || 0);
      const itemRev = Number(item.price || 0) * qty;
      const itemCost = getTxCost(s.id, item.productId, qty);
      const itemProfit = itemRev - itemCost;

      totalCost += itemCost;
      unitsSold += qty;

      let groupKey = dateKey;
      if (breakdownBy === 'Product') groupKey = item.productName;
      else if (breakdownBy === 'Category') groupKey = prod?.category || 'Other';
      else if (breakdownBy === 'Payment method') groupKey = s.paymentMethod || 'Cash';
      else if (breakdownBy === 'Channel') groupKey = 'Walk-in';
      else if (breakdownBy === 'Courier') groupKey = 'Walk-in (In-store)';
      else if (breakdownBy === 'Size/Package') groupKey = item.variantLabel || 'Standard';

      addToGroup(groupKey, qty, itemRev, itemProfit);

      if (!productMap[item.productId]) {
        productMap[item.productId] = { name: item.productName, units: 0, revenue: 0 };
      }
      productMap[item.productId].units += qty;
      productMap[item.productId].revenue += itemRev;
    }
  }

  const breakdown = Object.values(groupMap).sort((a, b) =>
    breakdownBy === 'Date' ? a.group.localeCompare(b.group) : b.revenue - a.revenue
  );

  const topProducts = Object.values(productMap)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 5);

  const staffPerformance = Object.values(staffMap).sort((a, b) => b.revenue - a.revenue);
  const netRevenue = Math.max(0, grossRevenue - approvedRefunds);
  const completedOrders = onlineOrders.length + walkInSales.length;

  return {
    grossRevenue,
    approvedRefunds,
    revenue: netRevenue,
    grossProfit: netRevenue - totalCost,
    completedOrders,
    avgSale: completedOrders > 0 ? netRevenue / completedOrders : 0,
    unitsSold,
    noCostDataCount,
    breakdown,
    topProducts,
    staffPerformance,
  };
}

export function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>): void {
  const escape = (val: string | number) => `"${String(val).replace(/"/g, '""')}"`;
  const csv = [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
