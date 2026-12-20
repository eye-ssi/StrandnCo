import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  LayoutDashboard,
  Package,
  Users,
  Banknote,
  Receipt,
  Inbox,
  Boxes,
  MessageSquare,
  BarChart3,
  UserCog,
  Clock,
  Settings,
  LogOut,
  X,
  LucideIcon,
} from 'lucide-react';
import { JacohTulipIcon } from '@/components/JacohLogo';
import { useAuth } from '@/context/AuthContext';
import { fetchAlertSummaryFromSupabase, getAlertSummary } from '@/lib/alertsService';
import { getOnlineOrders, syncOrdersFromSupabase } from '@/lib/orderService';

interface NavItem {
  label: string;
  href: string;
  icon: LucideIcon;
}

const OWNER_NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard',         href: '/admin/dashboard',      icon: LayoutDashboard },
  { label: 'Product',           href: '/admin/products',       icon: Package },
  { label: 'Customer',          href: '/admin/customers',      icon: Users },
  { label: 'Sales',             href: '/admin/sales',           icon: Banknote },
  { label: 'Incoming Orders',   href: '/admin/incoming-orders', icon: Inbox },
  { label: 'Orders',            href: '/admin/transactions',    icon: Receipt },
  { label: 'Inventory',         href: '/admin/inventory',      icon: Boxes },
  { label: 'Customer Feedback', href: '/admin/feedback',       icon: MessageSquare },
  { label: 'Reports',           href: '/admin/reports',        icon: BarChart3 },
  { label: 'Users',             href: '/admin/users',          icon: UserCog },
  { label: 'Activity',          href: '/admin/activity',       icon: Clock },
  { label: 'Store Settings',    href: '/admin/store-settings', icon: Settings },
];

const STAFF_NAV_ITEMS: NavItem[] = [
  { label: 'Dashboard', href: '/admin/dashboard',    icon: LayoutDashboard },
  { label: 'Product',   href: '/admin/products',     icon: Package },
  { label: 'Sales',           href: '/admin/sales',           icon: Banknote },
  { label: 'Incoming Orders', href: '/admin/incoming-orders', icon: Inbox },
  { label: 'Orders',          href: '/admin/transactions',    icon: Receipt },
  { label: 'Inventory', href: '/admin/inventory',    icon: Boxes },
];

interface AdminSidebarProps {
  mobileOpen?: boolean;
  onClose?: () => void;
}

export function AdminSidebar({ mobileOpen = false, onClose }: AdminSidebarProps) {
  const { pathname } = useLocation();
  const { user } = useAuth();
  const isOwner = user?.role === 'owner';
  const navItems = isOwner ? OWNER_NAV_ITEMS : STAFF_NAV_ITEMS;
  const [lowStockCount, setLowStockCount] = useState(() => getAlertSummary().totalAlertCount);
  const [pendingOrdersCount, setPendingOrdersCount] = useState(
    () => getOnlineOrders().filter((o) => o.orderStatus === 'pending').length
  );

  useEffect(() => {
    const refresh = () => {
      void fetchAlertSummaryFromSupabase().then((s) => setLowStockCount(s.totalAlertCount));
      void syncOrdersFromSupabase().then((list) => {
        setPendingOrdersCount(list.filter((o) => o.orderStatus === 'pending').length);
      });
    };
    refresh();
    const interval = setInterval(refresh, 5000);
    window.addEventListener('storage', refresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener('storage', refresh);
    };
  }, []);

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 md:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-white border-r border-[#EBE5DF] min-h-screen flex flex-col flex-shrink-0 transform transition-transform duration-200 ease-out md:static md:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'
        }`}
      >
        {/* Header / Logo */}
        <div className="px-6 py-5 border-b border-[#EBE5DF] flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <JacohTulipIcon size={28} />
            <div>
              <p className="text-[#221C1A] font-serif font-bold text-lg tracking-tight leading-none">
                Strand &amp; Co.
              </p>
              <p className="text-[9px] text-[#B86544] mt-0.5 uppercase tracking-widest font-bold">
                {isOwner ? 'JACOH OWNER' : 'JACOH STAFF'}
              </p>
            </div>
          </div>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="md:hidden p-1.5 rounded-lg text-stone-500 hover:text-[#221C1A] hover:bg-[#FAF7F2]"
              aria-label="Close sidebar"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

      {/* Navigation */}
      <nav className="flex-1 py-4 flex flex-col gap-0.5">
        {navItems.map((item) => {
          const isActive = pathname.includes(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              to={item.href}
              onClick={onClose}
              className={`flex items-center gap-3 px-4 py-2.5 text-xs font-semibold mx-3 rounded-xl transition-all ${
                isActive
                  ? 'bg-[#B86544] text-white shadow-xs'
                  : 'text-stone-600 hover:bg-[#FAF7F2]'
              }`}
            >
              <Icon className="w-5 h-5 flex-shrink-0" strokeWidth={1.75} />
              <span className="flex-1">{item.label}</span>
              {item.href === '/admin/incoming-orders' && pendingOrdersCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                    isActive ? 'bg-white text-[#B86544]' : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {pendingOrdersCount}
                </span>
              )}
              {item.href === '/admin/inventory' && lowStockCount > 0 && (
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                    isActive ? 'bg-white text-[#B86544]' : 'bg-red-100 text-red-700'
                  }`}
                >
                  {lowStockCount}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {/* Logout */}
      <div className="px-3 py-3 border-t border-[#EBE5DF] flex flex-col gap-1">
        <Link
          to="/admin/logout"
          onClick={onClose}
          className={`flex items-center gap-3 px-4 py-2 text-xs font-semibold rounded-xl transition-all ${
            pathname.includes('/admin/logout')
              ? 'bg-[#B86544] text-white shadow-xs'
              : 'text-stone-600 hover:bg-[#FAF7F2]'
          }`}
        >
          <LogOut className="w-5 h-5 flex-shrink-0" strokeWidth={1.75} />
          <span>Logout</span>
        </Link>
      </div>

      {/* Store Link */}
      <div className="p-4 border-t border-[#EBE5DF]">
        <Link
          to="/"
          onClick={onClose}
          className="block text-center text-xs font-semibold text-[#B86544] hover:underline"
        >
          ← Return to Storefront
        </Link>
      </div>
    </aside>
    </>
  );
}

export default AdminSidebar;
