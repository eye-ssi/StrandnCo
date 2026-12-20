import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, XCircle } from 'lucide-react';
import AdminLayout from '@/components/admin/AdminLayout';
import { useAuth } from '@/context/AuthContext';
import {
  acceptOnlineOrder,
  advanceOrderStatus,
  formatPaymentMethodLabel,
  getOnlineOrders,
  ManagedOrder,
  rejectOnlineOrder,
  syncOrdersFromSupabase,
} from '@/lib/orderService';

export function IncomingOrders() {
  const { user } = useAuth();
  const [orders, setOrders] = useState<ManagedOrder[]>(() => getOnlineOrders());
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const [rejectTarget, setRejectTarget] = useState<ManagedOrder | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const showToast = (type: 'ok' | 'err', msg: string) => {
    setToast({ type, msg });
    setTimeout(() => setToast(null), 4500);
  };

  useEffect(() => {
    const refresh = () => {
      void syncOrdersFromSupabase().then((list) => setOrders(list));
    };
    refresh();
    const interval = setInterval(refresh, 5000);
    const onStorage = () => setOrders(getOnlineOrders());
    window.addEventListener('storage', onStorage);
    return () => {
      clearInterval(interval);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const pendingOrders = orders.filter((o) => o.orderStatus === 'pending');
  const activeOrders = orders.filter(
    (o) =>
      o.orderStatus === 'accepted' ||
      o.orderStatus === 'preparing' ||
      o.orderStatus === 'ready_for_delivery'
  );

  const handleAccept = (order: ManagedOrder) => {
    const res = acceptOnlineOrder(
      order.id,
      user?.email || 'staff',
      user?.name || user?.email || 'Staff'
    );
    if (res.ok === false) {
      showToast('err', res.error);
      setOrders(getOnlineOrders());
      return;
    }
    setOrders(res.orders);
    showToast('ok', `Order ${order.id} accepted and stock deducted.`);
  };

  const handleConfirmReject = (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    const res = rejectOnlineOrder(
      rejectTarget.id,
      rejectReason,
      user?.name || user?.email || 'Staff'
    );
    if (res.ok === false) {
      showToast('err', res.error);
      return;
    }
    setOrders(res.orders);
    showToast(
      'ok',
      res.order.refundFlagged
        ? `Order ${rejectTarget.id} rejected and flagged for refund.`
        : `Order ${rejectTarget.id} rejected.`
    );
    setRejectTarget(null);
    setRejectReason('');
  };

  const handleAdvanceActive = (order: ManagedOrder) => {
    const tracking =
      order.orderStatus === 'preparing'
        ? order.trackingNumber || `TRK-${Date.now().toString(36).toUpperCase()}`
        : order.trackingNumber;
    const res = advanceOrderStatus(order.id, {
      courier: order.courier,
      trackingNumber: tracking,
      actor: user?.name || user?.email || 'Staff',
    });
    if (res.ok === false) {
      showToast('err', res.error);
      return;
    }
    setOrders(res.orders);
    showToast('ok', `Order ${order.id} updated.`);
  };

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-serif font-bold text-[#221C1A]">
              Incoming Orders ({pendingOrders.length})
            </h1>
            <p className="text-xs text-[#6B5D54] mt-1">
              New customer orders appear automatically every 5 seconds. Accept to deduct stock and start fulfillment.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-800">
            <Clock className="w-4 h-4" />
            Live Queue
          </span>
        </div>

        {toast && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs font-medium ${
              toast.type === 'err'
                ? 'border-red-200 bg-red-50 text-red-700'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700'
            }`}
          >
            {toast.msg}
          </div>
        )}

        {/* Pending Queue */}
        <div className="space-y-3">
          <h2 className="text-xs font-bold uppercase tracking-wider text-stone-400">
            Pending Acceptance ({pendingOrders.length})
          </h2>

          {pendingOrders.length === 0 ? (
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-10 text-center text-xs text-stone-400">
              No pending incoming orders right now.
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {pendingOrders.map((order) => (
                <div
                  key={order.id}
                  className="bg-white rounded-2xl border border-[#EBE5DF] p-5 shadow-xs space-y-4"
                >
                  <div className="flex items-start justify-between gap-3 pb-3 border-b border-stone-100">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-sm font-bold text-[#221C1A]">
                          {order.id}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-amber-100 text-amber-800">
                          Pending
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-[#221C1A] mt-1">
                        {order.customerName}
                      </p>
                      <p className="text-[11px] text-stone-400">
                        {new Date(order.createdAt).toLocaleString()}
                      </p>
                    </div>

                    <div className="text-right">
                      <p className="text-base font-extrabold text-[#B86544]">
                        ₱{order.total.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                      </p>
                      <p className="text-[11px] font-semibold text-stone-600 mt-0.5">
                        {formatPaymentMethodLabel(order.paymentMethod)} ·{' '}
                        <span
                          className={`uppercase font-bold ${
                            order.paymentStatus === 'paid' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {order.paymentStatus}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="space-y-1 text-xs text-stone-700">
                    {order.items.map((item, idx) => (
                      <div key={idx} className="flex justify-between">
                        <span>
                          {item.productName} ({item.variant}) × <strong>{item.qty}</strong>
                        </span>
                        <span>
                          ₱{(item.price * item.qty).toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => handleAccept(order)}
                      className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Accept Order
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRejectTarget(order);
                        setRejectReason('');
                      }}
                      className="flex-1 py-2.5 rounded-xl border border-red-200 text-red-600 hover:bg-red-50 text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <XCircle className="w-4 h-4" />
                      Reject
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Active Accepted Orders */}
        {activeOrders.length > 0 && (
          <div className="space-y-3 pt-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-stone-400">
              In Fulfillment ({activeOrders.length})
            </h2>
            <div className="bg-white rounded-2xl border border-[#EBE5DF] overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-[#EBE5DF] text-[11px] font-bold uppercase tracking-wider text-stone-400">
                    <th className="py-3 px-4">Order ID</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Total</th>
                    <th className="py-3 px-4 text-right">Next Step</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {activeOrders.map((o) => {
                    const nextLabel =
                      o.orderStatus === 'accepted'
                        ? 'Mark Preparing'
                        : o.orderStatus === 'preparing'
                          ? 'Mark Out for Delivery'
                          : 'Mark Completed';
                    return (
                      <tr key={o.id}>
                        <td className="py-3 px-4 font-mono font-bold">{o.id}</td>
                        <td className="py-3 px-4">{o.customerName}</td>
                        <td className="py-3 px-4 capitalize font-semibold text-[#B86544]">
                          {o.orderStatus.replace(/_/g, ' ')}
                        </td>
                        <td className="py-3 px-4 font-bold">
                          ₱{o.total.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <button
                            type="button"
                            onClick={() => handleAdvanceActive(o)}
                            className="px-3 py-1.5 rounded-lg bg-[#B86544] text-white text-[11px] font-semibold hover:bg-[#a05537]"
                          >
                            {nextLabel}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Reject Reason Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <form
            onSubmit={handleConfirmReject}
            className="bg-white rounded-2xl border border-[#EBE5DF] p-6 w-full max-w-md space-y-4"
          >
            <h3 className="text-base font-bold text-[#221C1A]">
              Reject Order {rejectTarget.id}
            </h3>
            <p className="text-xs text-stone-500">
              Stock will not be deducted.{' '}
              {rejectTarget.paymentStatus === 'paid' &&
                'Because this order was paid online, it will be flagged for refund.'}
            </p>
            <div>
              <label className="block text-[11px] font-bold uppercase text-stone-400 mb-1">
                Rejection Reason *
              </label>
              <input
                type="text"
                required
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Out of stock / Unable to fulfill"
                className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                className="px-4 py-2 rounded-xl border border-[#EBE5DF] text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-red-600 text-white text-xs font-semibold hover:bg-red-700"
              >
                Confirm Reject
              </button>
            </div>
          </form>
        </div>
      )}
    </AdminLayout>
  );
}

export default IncomingOrders;
