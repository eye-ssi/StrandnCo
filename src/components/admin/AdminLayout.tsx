import { useState, useMemo, useEffect, useRef } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { Bell, AlertTriangle, AlertCircle, Menu } from 'lucide-react';
import { AdminSidebar } from './AdminSidebar';
import { useAuth } from '@/context/AuthContext';
import { getProducts } from '@/lib/productService';
import { getOnlineOrders, syncOrdersFromSupabase } from '@/lib/orderService';
import { getCustomers } from '@/lib/customerService';
import { checkAndRunScheduledSync } from '@/lib/dailySyncService';
import {
  fetchAlertSummaryFromSupabase,
  fetchBellNotificationsFromSupabase,
  getBellNotifications,
} from '@/lib/alertsService';

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isOwner = user?.role === 'owner';

  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [showNotifs, setShowNotifs] = useState(false);
  const [liveTick, setLiveTick] = useState(0);
  const [newOrderToast, setNewOrderToast] = useState('');
  const prevPendingRef = useRef<number>(
    getOnlineOrders().filter((o) => o.orderStatus === 'pending').length
  );

  useEffect(() => {
    setMobileSidebarOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    checkAndRunScheduledSync();
    void Promise.all([
      fetchBellNotificationsFromSupabase(),
      fetchAlertSummaryFromSupabase(),
      syncOrdersFromSupabase(),
    ]).then(() => {
      const pendingCount = getOnlineOrders().filter((o) => o.orderStatus === 'pending').length;
      prevPendingRef.current = pendingCount;
      setLiveTick((t) => t + 1);
    });
    const timer = setInterval(checkAndRunScheduledSync, 60000);
    const poll = setInterval(() => {
      void syncOrdersFromSupabase().then((list) => {
        const pendingCount = list.filter((o) => o.orderStatus === 'pending').length;
        if (pendingCount > prevPendingRef.current) {
          setNewOrderToast(`New customer order received (${pendingCount} pending)`);
          setTimeout(() => setNewOrderToast(''), 5000);
        }
        prevPendingRef.current = pendingCount;
        setLiveTick((t) => t + 1);
      });
    }, 5000);
    const onStorage = () => setLiveTick((t) => t + 1);
    window.addEventListener('storage', onStorage);
    return () => {
      clearInterval(timer);
      clearInterval(poll);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const alerts = useMemo(() => getBellNotifications(), [liveTick]);
  const pendingOrders = useMemo(
    () => getOnlineOrders().filter((o) => o.orderStatus === 'pending'),
    [liveTick]
  );
  const totalBellCount = alerts.length + pendingOrders.length;

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    const results: Array<{ type: string; label: string; sub: string; href: string }> = [];

    for (const p of getProducts()) {
      if (p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)) {
        results.push({
          type: 'Product',
          label: p.name,
          sub: p.sku,
          href: '/admin/products',
        });
      }
    }
    for (const o of getOnlineOrders()) {
      if (o.id.toLowerCase().includes(q) || o.customerName.toLowerCase().includes(q)) {
        results.push({
          type: 'Order',
          label: o.id,
          sub: `${o.customerName} · ${o.status}`,
          href: '/admin/transactions',
        });
      }
    }
    if (isOwner) {
      for (const c of getCustomers()) {
        if (c.name.toLowerCase().includes(q) || c.email.toLowerCase().includes(q)) {
          results.push({
            type: 'Customer',
            label: c.name,
            sub: c.email || c.phone,
            href: '/admin/customers',
          });
        }
      }
    }
    return results.slice(0, 8);
  }, [searchQuery, isOwner]);

  return (
    <div className="flex min-h-screen bg-gray-50">
      <AdminSidebar
        mobileOpen={mobileSidebarOpen}
        onClose={() => setMobileSidebarOpen(false)}
      />
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="bg-white border-b border-[#EBE5DF] px-3 sm:px-6 py-3 flex items-center justify-between gap-2 sm:gap-4 sticky top-0 z-30">
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            className="md:hidden p-2 rounded-xl border border-[#EBE5DF] text-stone-600 hover:bg-[#FAF7F2] flex-shrink-0"
            aria-label="Open navigation menu"
          >
            <Menu className="w-5 h-5" />
          </button>

          {/* Global Search */}
          <div className="relative flex-1 min-w-0 max-w-md">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isOwner
                  ? 'Search products, orders, customers...'
                  : 'Search products, orders...'
              }
              className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] bg-[#FAF7F2]/60 text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
            />
            {searchResults.length > 0 && (
              <div className="absolute left-0 right-0 mt-1 bg-white border border-[#EBE5DF] rounded-xl shadow-lg z-40 overflow-hidden">
                {searchResults.map((r, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      navigate(r.href);
                    }}
                    className="w-full text-left px-3.5 py-2 hover:bg-[#FAF7F2] flex items-center justify-between text-xs border-b border-stone-100 last:border-0"
                  >
                    <div>
                      <span className="font-semibold text-[#221C1A]">{r.label}</span>
                      <span className="text-stone-400 ml-2">{r.sub}</span>
                    </div>
                    <span className="text-[10px] font-bold uppercase text-[#B86544]">{r.type}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Notification Bell & User Menu */}
          <div className="flex items-center gap-3">
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowNotifs((v) => !v)}
              className="relative p-2 rounded-xl border border-[#EBE5DF] hover:bg-[#FAF7F2] text-stone-600"
              aria-label="Notifications"
            >
              <Bell className="w-5 h-5" strokeWidth={1.75} />
              {totalBellCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center">
                  {totalBellCount}
                </span>
              )}
            </button>

            {showNotifs && (
              <div className="fixed sm:absolute left-3 right-3 sm:left-auto sm:right-0 top-16 sm:top-auto sm:mt-2 sm:w-80 bg-white border border-[#EBE5DF] rounded-2xl shadow-xl z-40 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-stone-400">
                    New Orders ({pendingOrders.length})
                  </h4>
                  <button
                    onClick={() => setShowNotifs(false)}
                    className="text-xs text-stone-400 hover:text-stone-700"
                  >
                    Close
                  </button>
                </div>
                {pendingOrders.length === 0 ? (
                  <p className="text-xs text-stone-400">No pending incoming orders.</p>
                ) : (
                  <div className="max-h-40 overflow-y-auto divide-y divide-stone-100">
                    {pendingOrders.slice(0, 5).map((o) => (
                      <Link
                        key={o.id}
                        to="/admin/incoming-orders"
                        onClick={() => setShowNotifs(false)}
                        className="py-2 text-xs flex justify-between gap-2 hover:bg-[#FAF7F2] px-1 rounded"
                      >
                        <div>
                          <p className="font-mono font-bold text-[#221C1A]">{o.id}</p>
                          <p className="text-[11px] text-stone-500">{o.customerName}</p>
                        </div>
                        <span className="font-bold text-[#B86544]">
                          ₱{o.total.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                        </span>
                      </Link>
                    ))}
                  </div>
                )}

                <div className="pt-2 border-t border-stone-100 flex items-center justify-between">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-stone-400">
                    Low-Stock Alerts ({alerts.length})
                  </h4>
                </div>
                {alerts.length === 0 ? (
                  <p className="text-xs text-stone-400 py-2">All variants are in stock.</p>
                ) : (
                  <div className="max-h-64 overflow-y-auto divide-y divide-stone-100">
                    {alerts.map((a) => {
                      const isOutOfStock = a.remainingQty === 0;
                      return (
                        <div key={a.id} className="py-2.5 text-xs flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="font-semibold text-[#221C1A]">{a.productName}</p>
                            <p className="text-[11px] text-stone-500">
                              {a.variantLabel} · {a.supplierName}
                              {a.supplierPhone ? ` (${a.supplierPhone})` : ''}
                            </p>
                          </div>
                          <span
                            className={`inline-flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                              isOutOfStock ? 'text-red-600' : 'text-amber-600'
                            }`}
                          >
                            {isOutOfStock ? (
                              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
                            ) : (
                              <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                            )}
                            <span>{isOutOfStock ? 'Out of stock' : `${a.remainingQty} left`}</span>
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <Link
            to="/admin/settings"
            className="flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-xl border border-[#EBE5DF] hover:bg-[#FAF7F2] text-xs font-semibold text-[#221C1A] flex-shrink-0"
          >
            <span className="w-5 h-5 rounded-full bg-[#B86544] text-white flex items-center justify-center text-[10px] font-bold">
              {(user?.name || 'U').charAt(0).toUpperCase()}
            </span>
            <span className="hidden sm:inline">{user?.name || 'My Profile'}</span>
          </Link>
          </div>
        </header>

        <main className="flex-1 p-3 sm:p-6 overflow-x-hidden">
          {newOrderToast && (
            <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 flex items-center justify-between text-xs font-semibold text-amber-900">
              <span>{newOrderToast}</span>
              <Link
                to="/admin/incoming-orders"
                className="underline text-[#B86544] font-bold"
              >
                View Incoming Orders
              </Link>
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}

export default AdminLayout;
