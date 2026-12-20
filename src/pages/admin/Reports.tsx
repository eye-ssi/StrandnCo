import { useState, useMemo, useEffect } from 'react';
import AdminLayout from '@/components/admin/AdminLayout';
import {
  BreakdownType,
  computeSalesAnalytics,
  downloadCsv,
  getPeriodDateRange,
} from '@/lib/analyticsService';
import { fetchAllOrdersForAnalytics, getOnlineOrders, ManagedOrder } from '@/lib/orderService';
import { getProducts } from '@/lib/productService';
import { getStoreSettings } from '@/lib/storeSettings';
import { getStockStatus } from '@/lib/inventoryService';
import { logActivity } from '@/lib/activityService';
import { OlapCubeExplorer } from '@/components/admin/OlapCubeExplorer';

const BREAKDOWN_OPTIONS: BreakdownType[] = [
  'Date',
  'Product',
  'Category',
  'Payment method',
  'Channel',
  'Courier',
  'Size/Package',
];

export function Reports() {
  const defaultRange = getPeriodDateRange('Month');
  const todayStr = defaultRange.toDate;

  const [fromDate, setFromDate] = useState(defaultRange.fromDate);
  const [toDate, setToDate] = useState(defaultRange.toDate);
  const [breakdownBy, setBreakdownBy] = useState<BreakdownType>('Date');
  const [exportMsg, setExportMsg] = useState('');
  const [activeTab, setActiveTab] = useState<'summary' | 'olap'>('summary');
  const [allOrders, setAllOrders] = useState<ManagedOrder[]>(() => getOnlineOrders());

  useEffect(() => {
    let active = true;
    void fetchAllOrdersForAnalytics().then((list) => {
      if (active) setAllOrders(list);
    });
    return () => {
      active = false;
    };
  }, []);

  const analytics = useMemo(
    () => computeSalesAnalytics(fromDate, toDate, breakdownBy, allOrders),
    [fromDate, toDate, breakdownBy, allOrders]
  );

  const paymentMethodTotals = useMemo(() => {
    const pm = computeSalesAnalytics(fromDate, toDate, 'Payment method', allOrders);
    const totals: Record<'GCash' | 'Maya' | 'Cash on Delivery' | 'Cash', number> = {
      GCash: 0,
      Maya: 0,
      'Cash on Delivery': 0,
      Cash: 0,
    };
    for (const row of pm.breakdown) {
      const k = row.group.trim().toLowerCase();
      if (k === 'gcash') totals.GCash += row.revenue;
      else if (k === 'maya' || k === 'paymaya') totals.Maya += row.revenue;
      else if (k === 'cod' || k === 'cash on delivery') totals['Cash on Delivery'] += row.revenue;
      else if (k === 'cash') totals.Cash += row.revenue;
    }
    return totals;
  }, [fromDate, toDate, allOrders]);

  const products = getProducts();
  const threshold = getStoreSettings().receipt.lowStockThreshold;

  const inventoryHealth = useMemo(() => {
    let totalUnits = 0;
    let lowStockCount = 0;
    let outOfStockCount = 0;
    const rows: Array<Array<string | number>> = [];

    for (const p of products) {
      for (const v of p.variants) {
        const stock = Number(v.stock || 0);
        const status = getStockStatus(stock, threshold);
        totalUnits += stock;
        if (status === 'Low Stock') lowStockCount += 1;
        if (status === 'Out of Stock') outOfStockCount += 1;
        rows.push([p.name, v.sku, v.label, p.category, stock, status]);
      }
    }
    return { totalUnits, lowStockCount, outOfStockCount, rows };
  }, [products, threshold]);

  const handleExportCsv = () => {
    if (analytics.breakdown.length === 0) {
      setExportMsg('No rows to export for this selection.');
      setTimeout(() => setExportMsg(''), 3500);
      return;
    }
    downloadCsv(
      `reports-${breakdownBy.toLowerCase().replace(/[^a-z0-9]/g, '-')}-${fromDate}-to-${toDate}.csv`,
      ['Group', 'Units Sold', 'Revenue (PHP)', 'Gross Profit (PHP)'],
      analytics.breakdown.map((r) => [
        r.group,
        r.unitsSold,
        r.revenue.toFixed(2),
        r.grossProfit.toFixed(2),
      ])
    );
    logActivity({
      module: 'Reports',
      action: `Exported ${breakdownBy} report CSV`,
      result: `${fromDate} to ${toDate}`,
    });
  };

  const handleExportInventoryCsv = () => {
    downloadCsv(
      `inventory-health-${todayStr}.csv`,
      ['Product', 'SKU', 'Size/Package', 'Category', 'Stock', 'Status'],
      inventoryHealth.rows
    );
  };

  const maxRev = Math.max(1, ...analytics.breakdown.map((r) => r.revenue));
  const maxTop = Math.max(1, ...analytics.topProducts.map((p) => p.revenue));

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-serif font-bold text-[#221C1A]">Reports</h1>
            <p className="text-xs text-[#6B5D54] mt-1">
              Completed sales analytics (walk-in sales, Delivered &amp; Refunded orders). A refund decided in a later period reduces Net revenue of that later period; past periods are not edited.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 print:hidden">
            <div className="inline-flex rounded-xl border border-[#EBE5DF] bg-[#FAF7F2] p-1">
              <button
                type="button"
                onClick={() => setActiveTab('summary')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  activeTab === 'summary'
                    ? 'bg-white text-[#221C1A] shadow-sm'
                    : 'text-[#6B5D54] hover:text-[#221C1A]'
                }`}
              >
                Sales &amp; Inventory Summary
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('olap')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  activeTab === 'olap'
                    ? 'bg-[#B86544] text-white shadow-sm'
                    : 'text-[#6B5D54] hover:text-[#221C1A]'
                }`}
              >
                OLAP Cube Explorer
              </button>
            </div>
            {activeTab === 'summary' && (
              <>
                <button
                  onClick={handleExportCsv}
                  className="px-4 py-2 rounded-xl border border-[#EBE5DF] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#221C1A]"
                >
                  Export CSV
                </button>
                <button
                  onClick={() => {
                    logActivity({
                      module: 'Reports',
                      action: `Printed ${breakdownBy} report`,
                      result: `${fromDate} to ${toDate}`,
                    });
                    window.print();
                  }}
                  className="px-4 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold"
                >
                  Print
                </button>
              </>
            )}
          </div>
        </div>

        {activeTab === 'olap' ? (
          <OlapCubeExplorer />
        ) : (
          <>

        {exportMsg && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800">
            {exportMsg}
          </div>
        )}

        {/* Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-white rounded-2xl border border-[#EBE5DF] p-4">
          <div>
            <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">From Date</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">To Date</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs"
            />
          </div>
          <div>
            <label className="block text-[10px] font-bold uppercase text-stone-400 mb-1">Breakdown</label>
            <select
              value={breakdownBy}
              onChange={(e) => setBreakdownBy(e.target.value as BreakdownType)}
              className="w-full px-3 py-2 rounded-xl border border-[#EBE5DF] text-xs bg-white"
            >
              {BREAKDOWN_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
            <p className="text-[10px] font-bold uppercase text-stone-400">Sales Revenue</p>
            <p className="text-xl font-bold text-[#221C1A] mt-1">
              ₱{analytics.revenue.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
            <p className="text-[10px] font-bold uppercase text-stone-400">Gross Profit</p>
            <p className="text-xl font-bold text-emerald-700 mt-1">
              ₱{analytics.grossProfit.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
            <p className="text-[10px] font-bold uppercase text-stone-400">Completed Orders</p>
            <p className="text-xl font-bold text-[#221C1A] mt-1">{analytics.completedOrders}</p>
          </div>
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
            <p className="text-[10px] font-bold uppercase text-stone-400">Units Sold</p>
            <p className="text-xl font-bold text-[#B86544] mt-1">{analytics.unitsSold}</p>
          </div>
        </div>

        {/* Payment Method Breakdown */}
        <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
          <h2 className="text-xs font-bold uppercase tracking-wider text-stone-400 mb-3">
            Payment Method Breakdown
          </h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {(['GCash', 'Maya', 'Cash on Delivery', 'Cash'] as const).map((method) => (
              <div key={method} className="rounded-xl bg-[#FAF7F2] border border-[#EBE5DF] p-3">
                <p className="text-[11px] font-semibold text-stone-500">{method}</p>
                <p className="text-base font-bold text-[#221C1A] mt-0.5">
                  ₱{paymentMethodTotals[method].toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Charts */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#221C1A]">Sales by {breakdownBy}</h3>
            {analytics.breakdown.length === 0 ? (
              <p className="text-xs text-stone-400 py-6 text-center">No completed sales in this range.</p>
            ) : (
              <div className="space-y-2">
                {analytics.breakdown.slice(0, 8).map((r) => (
                  <div key={r.group} className="flex items-center gap-3 text-xs">
                    <span className="w-28 truncate text-stone-600">{r.group}</span>
                    <div className="flex-1 bg-stone-100 rounded-full h-3 overflow-hidden">
                      <div
                        className="bg-[#B86544] h-full rounded-full"
                        style={{ width: `${Math.max(4, (r.revenue / maxRev) * 100)}%` }}
                      />
                    </div>
                    <span className="w-20 text-right font-semibold">₱{r.revenue.toLocaleString('en-PH')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#221C1A]">Top Performers</h3>
            {analytics.topProducts.length === 0 ? (
              <p className="text-xs text-stone-400 py-6 text-center">No completed sales in this range.</p>
            ) : (
              <div className="space-y-2">
                {analytics.topProducts.map((p) => (
                  <div key={p.name} className="flex items-center gap-3 text-xs">
                    <span className="w-36 truncate text-stone-600">{p.name}</span>
                    <div className="flex-1 bg-stone-100 rounded-full h-3 overflow-hidden">
                      <div
                        className="bg-[#221C1A] h-full rounded-full"
                        style={{ width: `${Math.max(4, (p.revenue / maxTop) * 100)}%` }}
                      />
                    </div>
                    <span className="w-20 text-right font-semibold">₱{p.revenue.toLocaleString('en-PH')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Breakdown Table */}
        <div className="bg-white rounded-2xl border border-[#EBE5DF] overflow-x-auto">
          <div className="px-5 py-3.5 border-b border-[#EBE5DF]">
            <h3 className="text-sm font-bold text-[#221C1A]">{breakdownBy} Breakdown</h3>
          </div>
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#EBE5DF] text-[11px] font-bold uppercase text-stone-400">
                <th className="py-3 px-4">Group</th>
                <th className="py-3 px-4">Units Sold</th>
                <th className="py-3 px-4">Revenue</th>
                <th className="py-3 px-4">Gross Profit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 text-xs">
              {analytics.breakdown.map((r) => (
                <tr key={r.group}>
                  <td className="py-3 px-4 font-semibold text-[#221C1A]">{r.group}</td>
                  <td className="py-3 px-4">{r.unitsSold}</td>
                  <td className="py-3 px-4 font-semibold">
                    ₱{r.revenue.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                  </td>
                  <td className="py-3 px-4 font-semibold text-emerald-700">
                    ₱{r.grossProfit.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                  </td>
                </tr>
              ))}
              {analytics.breakdown.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-stone-400">
                    No rows for this selection.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Inventory Health + Staff Performance */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#221C1A]">Inventory Health</h3>
              <button
                onClick={handleExportInventoryCsv}
                className="px-3 py-1.5 rounded-lg border border-[#EBE5DF] text-xs font-semibold text-[#B86544] hover:bg-[#FAF7F2] print:hidden"
              >
                Export inventory CSV
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-center">
              <div className="bg-[#FAF7F2] rounded-xl p-3">
                <p className="text-[10px] font-bold uppercase text-stone-400">Total Units</p>
                <p className="text-lg font-bold text-[#221C1A] mt-1">{inventoryHealth.totalUnits}</p>
              </div>
              <div className="bg-amber-50 rounded-xl p-3">
                <p className="text-[10px] font-bold uppercase text-amber-700">Low Stock</p>
                <p className="text-lg font-bold text-amber-800 mt-1">{inventoryHealth.lowStockCount}</p>
              </div>
              <div className="bg-red-50 rounded-xl p-3">
                <p className="text-[10px] font-bold uppercase text-red-700">Out of Stock</p>
                <p className="text-lg font-bold text-red-700 mt-1">{inventoryHealth.outOfStockCount}</p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-3 overflow-x-auto">
            <h3 className="text-sm font-bold text-[#221C1A]">Staff Performance (Walk-in Sales)</h3>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#EBE5DF] text-[10px] font-bold uppercase text-stone-400">
                  <th className="py-2 pr-3">Staff</th>
                  <th className="py-2 pr-3">Number of Sales</th>
                  <th className="py-2">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {analytics.staffPerformance.map((sp) => (
                  <tr key={sp.staff}>
                    <td className="py-2 pr-3 font-semibold text-[#221C1A]">{sp.staff}</td>
                    <td className="py-2 pr-3">{sp.salesCount}</td>
                    <td className="py-2 font-semibold">
                      ₱{sp.revenue.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                    </td>
                  </tr>
                ))}
                {analytics.staffPerformance.length === 0 && (
                  <tr>
                    <td colSpan={3} className="py-4 text-center text-stone-400">
                      No walk-in sales recorded in this period.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
          </>
        )}
      </div>
    </AdminLayout>
  );
}

export default Reports;
