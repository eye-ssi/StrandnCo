import { useState, useMemo, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import AdminLayout from '@/components/admin/AdminLayout';
import { useAuth } from '@/context/AuthContext';
import { getProducts } from '@/lib/productService';
import { fetchAllOrdersForAnalytics, getOnlineOrders, ManagedOrder } from '@/lib/orderService';
import { getWalkInSales } from '@/lib/salesService';
import { getStoreSettings } from '@/lib/storeSettings';
import { getOpenInquiriesCount } from '@/lib/feedbackService';
import { fetchAlertSummaryFromSupabase, getAlertSummary } from '@/lib/alertsService';
import { computeSalesAnalytics, getPeriodDateRange, toManilaDateStr } from '@/lib/analyticsService';

type PeriodKey = 'Today' | 'Week' | 'Month';

export function Dashboard() {
  const { user } = useAuth();
  const location = useLocation();
  const accessDenied = (location.state as { accessDenied?: string } | null)?.accessDenied;
  const isOwner = user?.role === 'owner';

  const [period, setPeriod] = useState<PeriodKey>('Month');

  const products = getProducts();
  const [analyticsOrders, setAnalyticsOrders] = useState<ManagedOrder[]>(() => getOnlineOrders());
  const onlineOrders = analyticsOrders;
  const walkInSales = getWalkInSales();
  const threshold = getStoreSettings().receipt.lowStockThreshold;

  useEffect(() => {
    let active = true;
    void fetchAllOrdersForAnalytics().then((list) => {
      if (active) setAnalyticsOrders(list);
    });
    return () => {
      active = false;
    };
  }, []);

  const todayStr = toManilaDateStr(new Date());
  const { fromDate, toDate } = useMemo(() => getPeriodDateRange(period), [period]);

  const metrics = useMemo(() => {
    const dateAnalytics = computeSalesAnalytics(fromDate, toDate, 'Date', analyticsOrders);
    const catAnalytics = computeSalesAnalytics(fromDate, toDate, 'Category', analyticsOrders);
    return {
      revenue: dateAnalytics.revenue,
      grossProfit: dateAnalytics.grossProfit,
      transactions: dateAnalytics.completedOrders,
      avgSale: dateAnalytics.avgSale,
      itemsSold: dateAnalytics.unitsSold,
      topProducts: dateAnalytics.topProducts,
      salesOverTime: dateAnalytics.breakdown.map((b) => [b.group, b.revenue] as [string, number]),
      salesByCategory: catAnalytics.breakdown.map((b) => [b.group, b.unitsSold] as [string, number]),
    };
  }, [fromDate, toDate, analyticsOrders]);

  // Attention & Staff metrics
  const placedOrders = onlineOrders.filter((o) => o.status === 'Placed');
  const packedOrders = onlineOrders.filter((o) => o.status === 'Packed');
  const placedToday = placedOrders.filter((o) => o.createdAt.split('T')[0] === todayStr);
  const todaysWalkInCount = walkInSales.filter((s) => s.createdAt.split('T')[0] === todayStr).length;

  const [alertSummary, setAlertSummary] = useState(() => getAlertSummary());
  useEffect(() => {
    void fetchAlertSummaryFromSupabase().then(setAlertSummary);
  }, []);
  const lowStockVariants = alertSummary.items;

  const recentOrders = useMemo(() => {
    const combined = [
      ...onlineOrders.map((o) => ({
        id: o.id,
        customer: o.customerName,
        date: o.createdAt.split('T')[0],
        channel: 'Online' as const,
        total: o.total,
        status: o.status,
      })),
      ...walkInSales.map((s) => ({
        id: s.id,
        customer: s.customerName,
        date: s.createdAt.split('T')[0],
        channel: 'Walk-in' as const,
        total: s.total,
        status: s.status,
      })),
    ];
    return combined.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
  }, [onlineOrders, walkInSales]);

  // ─── STAFF DASHBOARD ───
  if (!isOwner) {
    return (
      <AdminLayout>
        <div className="space-y-6">
          {accessDenied && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
              {accessDenied}
            </div>
          )}
          <div>
            <h1 className="text-2xl font-serif font-bold text-[#221C1A]">Today&apos;s Work</h1>
            <p className="text-xs text-[#6B5D54] mt-1">
              Welcome, {user?.name || 'Staff'}. Here is your daily queue.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Link to="/admin/transactions" className="bg-white rounded-2xl border border-[#EBE5DF] p-5 hover:border-[#B86544]">
              <p className="text-[11px] font-bold uppercase text-stone-400">New Orders (Today)</p>
              <p className="text-2xl font-bold text-[#221C1A] mt-2">{placedToday.length}</p>
            </Link>
            <Link to="/admin/transactions" className="bg-white rounded-2xl border border-[#EBE5DF] p-5 hover:border-[#B86544]">
              <p className="text-[11px] font-bold uppercase text-stone-400">Orders to Pack</p>
              <p className="text-2xl font-bold text-[#B86544] mt-2">{placedOrders.length}</p>
            </Link>
            <Link to="/admin/transactions" className="bg-white rounded-2xl border border-[#EBE5DF] p-5 hover:border-[#B86544]">
              <p className="text-[11px] font-bold uppercase text-stone-400">Orders to Ship</p>
              <p className="text-2xl font-bold text-blue-600 mt-2">{packedOrders.length}</p>
            </Link>
            <Link to="/admin/inventory" className="bg-white rounded-2xl border border-[#EBE5DF] p-5 hover:border-[#B86544]">
              <p className="text-[11px] font-bold uppercase text-stone-400">Low-Stock Alerts</p>
              <p className="text-2xl font-bold text-red-600 mt-2">{lowStockVariants.length}</p>
            </Link>
          </div>
        </div>
      </AdminLayout>
    );
  }

  // ─── OWNER DASHBOARD ───
  const maxDailyRev = Math.max(1, ...metrics.salesOverTime.map(([, v]) => v));
  const maxCatUnits = Math.max(1, ...metrics.salesByCategory.map(([, v]) => v));

  return (
    <AdminLayout>
      <div className="space-y-6">
        {accessDenied && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
            {accessDenied}
          </div>
        )}

        {/* Header + Period Toggle + Quick Actions */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-serif font-bold text-[#221C1A]">Owner Dashboard</h1>
            <p className="text-xs text-[#6B5D54] mt-1">
              Store performance, pending work, and inventory watch.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-[#EBE5DF] bg-white p-1">
              {(['Today', 'Week', 'Month'] as PeriodKey[]).map((p) => (
                <button
                  key={p}
                  onClick={() => setPeriod(p)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                    period === p ? 'bg-[#B86544] text-white' : 'text-stone-600 hover:bg-[#FAF7F2]'
                  }`}
                >
                  {p}
                </button>
              ))}
            </div>
            <Link
              to="/admin/sales"
              className="px-3.5 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-semibold"
            >
              + New Sale
            </Link>
            <Link
              to="/admin/customers"
              className="px-3.5 py-2 rounded-xl border border-[#EBE5DF] bg-white hover:bg-[#FAF7F2] text-xs font-semibold text-[#221C1A]"
            >
              + Add Walk-in Customer
            </Link>
          </div>
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
            <p className="text-[10px] font-bold uppercase text-stone-400">Revenue ({period})</p>
            <p className="text-lg font-bold text-[#221C1A] mt-1">
              ₱{metrics.revenue.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
            <p className="text-[10px] font-bold uppercase text-stone-400">Gross Profit</p>
            <p className="text-lg font-bold text-emerald-700 mt-1">
              ₱{metrics.grossProfit.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
            <p className="text-[10px] font-bold uppercase text-stone-400">Transactions</p>
            <p className="text-lg font-bold text-[#221C1A] mt-1">{metrics.transactions}</p>
          </div>
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
            <p className="text-[10px] font-bold uppercase text-stone-400">Average Sale</p>
            <p className="text-lg font-bold text-[#221C1A] mt-1">
              ₱{metrics.avgSale.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </p>
          </div>
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-4">
            <p className="text-[10px] font-bold uppercase text-stone-400">Items Sold</p>
            <p className="text-lg font-bold text-[#221C1A] mt-1">{metrics.itemsSold}</p>
          </div>
          <Link to="/admin/users" className="bg-white rounded-2xl border border-[#EBE5DF] p-4 hover:border-[#B86544]">
            <p className="text-[10px] font-bold uppercase text-stone-400">Pending Staff Requests</p>
            <p className="text-lg font-bold text-[#B86544] mt-1">0</p>
          </Link>
        </div>

        {/* Work that needs attention */}
        <div>
          <h2 className="text-xs font-bold uppercase tracking-wider text-stone-400 mb-3">
            Work That Needs Attention
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <Link to="/admin/transactions" className="bg-white rounded-xl border border-[#EBE5DF] p-3.5 hover:border-[#B86544]">
              <p className="text-[11px] text-stone-500">Orders to Process</p>
              <p className="text-xl font-bold text-[#221C1A] mt-1">{placedOrders.length}</p>
            </Link>
            <Link to="/admin/transactions" className="bg-white rounded-xl border border-[#EBE5DF] p-3.5 hover:border-[#B86544]">
              <p className="text-[11px] text-stone-500">Orders to Ship</p>
              <p className="text-xl font-bold text-blue-600 mt-1">{packedOrders.length}</p>
            </Link>
            <Link to="/admin/sales" className="bg-white rounded-xl border border-[#EBE5DF] p-3.5 hover:border-[#B86544]">
              <p className="text-[11px] text-stone-500">Today&apos;s Sales</p>
              <p className="text-xl font-bold text-emerald-700 mt-1">{todaysWalkInCount}</p>
            </Link>
            <Link to="/admin/inventory" className="bg-white rounded-xl border border-[#EBE5DF] p-3.5 hover:border-[#B86544]">
              <p className="text-[11px] text-stone-500">Low-Stock Items</p>
              <p className="text-xl font-bold text-red-600 mt-1">{lowStockVariants.length}</p>
            </Link>
            <Link to="/admin/feedback" className="bg-white rounded-xl border border-[#EBE5DF] p-3.5 hover:border-[#B86544]">
              <p className="text-[11px] text-stone-500">Open Inquiries</p>
              <p className="text-xl font-bold text-[#221C1A] mt-1">{getOpenInquiriesCount()}</p>
            </Link>
          </div>
        </div>

        {/* Waiting Orders & Low-Stock Watch */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#221C1A]">Online Orders Waiting for Action</h3>
              <Link to="/admin/transactions" className="text-xs font-semibold text-[#B86544] hover:underline">
                View all
              </Link>
            </div>
            <div className="divide-y divide-stone-100 text-xs">
              {[...placedOrders, ...packedOrders].slice(0, 5).map((o) => (
                <div key={o.id} className="py-2.5 flex items-center justify-between">
                  <div>
                    <span className="font-mono font-bold text-[#221C1A]">{o.id}</span>
                    <span className="text-stone-500 ml-2">{o.customerName}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                    {o.status}
                  </span>
                </div>
              ))}
              {placedOrders.length + packedOrders.length === 0 && (
                <p className="text-xs text-stone-400 py-4 text-center">No orders waiting.</p>
              )}
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#221C1A]">Low-Stock Watch</h3>
              <Link to="/admin/inventory" className="text-xs font-semibold text-[#B86544] hover:underline">
                View inventory
              </Link>
            </div>
            <div className="divide-y divide-stone-100 text-xs">
              {lowStockVariants.slice(0, 5).map((v) => (
                <div key={v.sku} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-[#221C1A]">{v.productName}</span>
                    <span className="text-stone-500 ml-1">({v.variantLabel})</span>
                    <span className="font-mono text-[10px] text-stone-400 ml-2">{v.sku}</span>
                    <p className="text-[10px] text-stone-500">
                      Supplier: {v.supplierName} ({v.supplierPhone || '—'})
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        v.status === 'Out of Stock'
                          ? 'bg-red-100 text-red-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {v.status} ({v.stock})
                    </span>
                    {isOwner && (
                      <Link
                        to={`/admin/inventory?tab=orders&restock=${v.productId}:${v.variantId}`}
                        className="px-2.5 py-1 rounded-lg bg-[#B86544] text-white text-[10px] font-semibold hover:bg-[#a05537]"
                      >
                        Restock Now
                      </Link>
                    )}
                  </div>
                </div>
              ))}
              {lowStockVariants.length === 0 && (
                <p className="text-xs text-stone-400 py-4 text-center">All variants are in stock.</p>
              )}
            </div>
          </div>
        </div>

        {/* Charts: Sales Over Time & Sales By Category */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#221C1A]">Sales Over Time ({period})</h3>
            {metrics.salesOverTime.length === 0 ? (
              <p className="text-xs text-stone-400 py-6 text-center">No completed sales in this period.</p>
            ) : (
              <div className="space-y-2">
                {metrics.salesOverTime.map(([day, rev]) => (
                  <div key={day} className="flex items-center gap-3 text-xs">
                    <span className="w-20 text-stone-500 font-mono text-[11px]">{day}</span>
                    <div className="flex-1 bg-stone-100 rounded-full h-3 overflow-hidden">
                      <div
                        className="bg-[#B86544] h-full rounded-full"
                        style={{ width: `${Math.max(4, (rev / maxDailyRev) * 100)}%` }}
                      />
                    </div>
                    <span className="w-20 text-right font-semibold">₱{rev.toLocaleString('en-PH')}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#221C1A]">Sales by Category (Units Sold)</h3>
            {metrics.salesByCategory.length === 0 ? (
              <p className="text-xs text-stone-400 py-6 text-center">No units sold in this period.</p>
            ) : (
              <div className="space-y-2">
                {metrics.salesByCategory.map(([cat, units]) => (
                  <div key={cat} className="flex items-center gap-3 text-xs">
                    <span className="w-24 text-stone-600 truncate">{cat}</span>
                    <div className="flex-1 bg-stone-100 rounded-full h-3 overflow-hidden">
                      <div
                        className="bg-[#221C1A] h-full rounded-full"
                        style={{ width: `${Math.max(4, (units / maxCatUnits) * 100)}%` }}
                      />
                    </div>
                    <span className="w-14 text-right font-semibold">{units} units</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Top Products & Recent Orders */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-3">
            <h3 className="text-sm font-bold text-[#221C1A]">Top Products</h3>
            <div className="divide-y divide-stone-100 text-xs">
              {metrics.topProducts.map((tp, idx) => (
                <div key={idx} className="py-2 flex justify-between">
                  <span className="font-medium text-[#221C1A] truncate pr-2">{tp.name}</span>
                  <span className="font-bold text-[#B86544] whitespace-nowrap">{tp.units} sold</span>
                </div>
              ))}
              {metrics.topProducts.length === 0 && (
                <p className="text-xs text-stone-400 py-4 text-center">No sales yet.</p>
              )}
            </div>
          </div>

          <div className="lg:col-span-2 bg-white rounded-2xl border border-[#EBE5DF] p-5 space-y-3 overflow-x-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#221C1A]">Recent Orders</h3>
              <Link to="/admin/transactions" className="text-xs font-semibold text-[#B86544] hover:underline">
                View all
              </Link>
            </div>
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#EBE5DF] text-[10px] font-bold uppercase text-stone-400">
                  <th className="py-2 pr-3">ID</th>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Channel</th>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Total</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {recentOrders.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2 pr-3 font-mono font-semibold">{r.id}</td>
                    <td className="py-2 pr-3">{r.customer}</td>
                    <td className="py-2 pr-3">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          r.channel === 'Online'
                            ? 'bg-blue-100 text-blue-700'
                            : 'bg-purple-100 text-purple-700'
                        }`}
                      >
                        {r.channel}
                      </span>
                    </td>
                    <td className="py-2 pr-3 text-stone-500">{r.date}</td>
                    <td className="py-2 pr-3 font-semibold">₱{r.total.toLocaleString('en-PH')}</td>
                    <td className="py-2">{r.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </AdminLayout>
  );
}

export default Dashboard;
