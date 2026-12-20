import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bell, Package } from 'lucide-react';
import { Navbar } from '@/components/Navbar';
import { useCustomerAuth } from '@/context/CustomerAuthContext';
import {
  cancelOnlineOrder as cancelLocalOrder,
  formatPaymentMethodLabel,
  FulfillmentStatus,
  getOnlineOrders,
  ManagedOrder,
  normalizePaymentMethod,
  PaymentStatus,
  saveOnlineOrders,
} from '@/lib/orderService';
import { cancelPayMongoOrder, createPayMongoCheckoutSession } from '@/lib/paymongoService';

const ORDER_STATUS_LABEL: Record<FulfillmentStatus, string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  preparing: 'Preparing',
  ready_for_delivery: 'Ready / Out for Delivery',
  completed: 'Completed',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

const ORDER_STATUS_BADGE: Record<FulfillmentStatus, string> = {
  pending: 'bg-amber-100 text-amber-800',
  accepted: 'bg-blue-100 text-blue-700',
  preparing: 'bg-indigo-100 text-indigo-700',
  ready_for_delivery: 'bg-purple-100 text-purple-700',
  completed: 'bg-emerald-100 text-emerald-700',
  rejected: 'bg-red-100 text-red-700',
  cancelled: 'bg-stone-200 text-stone-700',
};

export function MyOrders() {
  const { customer } = useCustomerAuth();
  const [orders, setOrders] = useState<ManagedOrder[]>(() => {
    if (!customer) return [];
    return getOnlineOrders().filter(
      (o) =>
        o.customerId === customer.id ||
        o.customerName.toLowerCase() === customer.name.toLowerCase()
    );
  });
  const [statusNotice, setStatusNotice] = useState<string>('');
  const [actionError, setActionError] = useState<string>('');
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const prevStatusRef = useRef<Record<string, FulfillmentStatus>>({});

  const handleCancelOrder = async (order: ManagedOrder) => {
    if (!customer) return;
    setActionError('');
    setBusyOrderId(order.id);
    try {
      const serverRes = await cancelPayMongoOrder(order.id, customer.id);
      if (!serverRes.ok) {
        setActionError(serverRes.error || 'Unable to cancel this order.');
        return;
      }
      cancelLocalOrder(order.id, 'Customer cancelled unpaid order', 'Customer');
      setOrders(
        getOnlineOrders().filter(
          (o) =>
            o.customerId === customer.id ||
            o.customerName.toLowerCase() === customer.name.toLowerCase()
        )
      );
      setStatusNotice(`Order ${order.id} has been cancelled.`);
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleRetryPayment = async (order: ManagedOrder) => {
    if (!customer) return;
    setActionError('');
    setBusyOrderId(order.id);
    try {
      const method =
        order.paymentMethod === 'maya'
          ? 'maya'
          : order.paymentMethod === 'qrph'
            ? 'qrph'
            : 'gcash';
      const session = await createPayMongoCheckoutSession({
        orderId: order.id,
        retry: true,
        paymentMethod: method,
        items: order.items,
        customerId: customer.id,
        customerName: customer.name,
        customerEmail: customer.email,
      });
      if (!session.ok) {
        setActionError(session.error || 'Unable to retry payment.');
        return;
      }
      window.location.href = session.checkoutUrl;
    } finally {
      setBusyOrderId(null);
    }
  };

  useEffect(() => {
    const map: Record<string, FulfillmentStatus> = {};
    for (const o of orders) map[o.id] = o.orderStatus;
    prevStatusRef.current = map;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!customer) return;

    const refresh = () => {
      const mine = getOnlineOrders().filter(
        (o) =>
          o.customerId === customer.id ||
          o.customerName.toLowerCase() === customer.name.toLowerCase()
      );

      for (const o of mine) {
        const prev = prevStatusRef.current[o.id];
        if (prev && prev !== o.orderStatus) {
          setStatusNotice(
            `Order ${o.id} status updated to ${ORDER_STATUS_LABEL[o.orderStatus]}`
          );
          setTimeout(() => setStatusNotice(''), 6000);
        }
        prevStatusRef.current[o.id] = o.orderStatus;
      }

      setOrders(mine);
    };

    const syncFromServer = async () => {
      try {
        const res = await fetch(
          `/api/paymongo-verify?customerId=${encodeURIComponent(
            customer.id
          )}&customerEmail=${encodeURIComponent(customer.email || '')}`
        );
        if (!res.ok) return;
        const json = await res.json();
        const serverOrders: any[] = Array.isArray(json?.orders) ? json.orders : [];
        if (serverOrders.length === 0) return;

        const allLocal = getOnlineOrders();
        const localMap = new Map(allLocal.map((o) => [o.id, o]));
        let changed = false;

        for (const s of serverOrders) {
          const existing = localMap.get(s.id);
          const rawStatus = String(s.status || 'pending').toLowerCase();
          const mappedOrderStatus: FulfillmentStatus =
            rawStatus === 'cancelled'
              ? 'cancelled'
              : rawStatus === 'rejected'
                ? 'rejected'
                : rawStatus === 'delivered' || rawStatus === 'completed'
                  ? 'completed'
                  : rawStatus === 'shipped'
                    ? 'ready_for_delivery'
                    : rawStatus === 'processing' || rawStatus === 'packed'
                      ? 'preparing'
                      : rawStatus === 'accepted'
                        ? 'accepted'
                        : 'pending';
          const mappedPayStatus = (s.payment_status || 'unpaid') as PaymentStatus;

          if (existing) {
            const effectiveOrderStatus: FulfillmentStatus =
              rawStatus === 'processing' && existing.orderStatus === 'accepted'
                ? 'accepted'
                : rawStatus === 'cancelled' && existing.orderStatus === 'rejected'
                  ? 'rejected'
                  : mappedOrderStatus;
            if (
              existing.paymentStatus !== mappedPayStatus ||
              existing.orderStatus !== effectiveOrderStatus ||
              existing.paymentReference !== (s.paymongo_payment_id || existing.paymentReference)
            ) {
              localMap.set(s.id, {
                ...existing,
                paymentStatus: mappedPayStatus,
                orderStatus: effectiveOrderStatus,
                paymentReference: s.paymongo_payment_id || existing.paymentReference,
                paidAt: s.paid_at || existing.paidAt,
                amountPaid: s.amount_paid ?? existing.amountPaid,
              });
              changed = true;
            }
          } else {
            localMap.set(s.id, {
              id: s.id,
              customerId: s.customer_id,
              customerName: s.customer_name,
              items: Array.isArray(s.items) ? s.items : [],
              subtotal: Number(s.subtotal || s.total || 0),
              total: Number(s.total || 0),
              status: s.status === 'cancelled' ? 'Cancelled' : s.status === 'delivered' ? 'Delivered' : 'Placed',
              orderStatus: mappedOrderStatus,
              paymentMethod: normalizePaymentMethod(s.payment_method),
              paymentStatus: mappedPayStatus,
              paymentReference: s.paymongo_payment_id || s.paymongo_checkout_id || null,
              amountPaid: s.amount_paid ?? null,
              paidAt: s.paid_at ?? null,
              orderType: 'online',
              gcashRef: '',
              deliveryAddress: s.delivery_address || '',
              courier: s.courier || 'J&T Express',
              trackingNumber: s.tracking_number || '',
              createdAt: s.created_at,
              statusHistory: [],
            });
            changed = true;
          }
        }

        if (changed) {
          saveOnlineOrders(Array.from(localMap.values()));
          refresh();
        }
      } catch {
        // Ignore network errors during background poll
      }
    };

    void syncFromServer();
    const interval = setInterval(() => {
      refresh();
      void syncFromServer();
    }, 5000);
    window.addEventListener('storage', refresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener('storage', refresh);
    };
  }, [customer]);

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#221C1A] flex flex-col font-sans">
      <Navbar />

      <main className="flex-1 max-w-5xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-10">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4 mb-6">
          <div>
            <h1 className="text-3xl font-serif font-bold text-[#221C1A]">My Orders</h1>
            <p className="text-xs text-stone-500 mt-1">
              Track your order status in real time. Updates automatically.
            </p>
          </div>
          <Link
            to="/shop"
            className="px-4 py-2 rounded-xl border border-[#EBE5DF] bg-white text-xs font-semibold text-[#221C1A] hover:border-[#B86544]"
          >
            Continue Shopping
          </Link>
        </div>

        {statusNotice && (
          <div className="mb-6 rounded-xl border border-[#C88A75] bg-white px-4 py-3 flex items-center gap-2.5 shadow-xs">
            <Bell className="w-4 h-4 text-[#B86544] flex-shrink-0" />
            <p className="text-xs font-semibold text-[#221C1A]">{statusNotice}</p>
          </div>
        )}

        {actionError && (
          <div className="mb-6 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
            {actionError}
          </div>
        )}

        {orders.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#EBE5DF] p-12 text-center">
            <Package className="w-10 h-10 text-stone-300 mx-auto mb-3" />
            <h2 className="text-lg font-bold text-[#221C1A]">No orders yet</h2>
            <p className="text-xs text-stone-500 mt-1">
              When you place an order, it will appear here with live status updates.
            </p>
            <Link
              to="/shop"
              className="mt-5 inline-block px-5 py-2.5 bg-[#B86544] text-white text-xs font-semibold rounded-xl hover:bg-[#a05537]"
            >
              Browse Products
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((order) => (
              <div
                key={order.id}
                className="bg-white rounded-2xl border border-[#EBE5DF] p-5 shadow-xs space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-stone-100">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-sm font-bold text-[#221C1A]">
                        {order.id}
                      </span>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          ORDER_STATUS_BADGE[order.orderStatus]
                        }`}
                      >
                        {ORDER_STATUS_LABEL[order.orderStatus]}
                      </span>
                    </div>
                    <p className="text-[11px] text-stone-400 mt-1">
                      Placed on {new Date(order.createdAt).toLocaleString()} ·{' '}
                      {formatPaymentMethodLabel(order.paymentMethod)} (
                      <span className="uppercase">{order.paymentStatus}</span>)
                    </p>
                  </div>

                  <div className="w-full sm:w-auto text-left sm:text-right space-y-2">
                    <div>
                      <p className="text-[11px] text-stone-400 uppercase font-semibold">Total</p>
                      <p className="text-base font-extrabold text-[#B86544]">
                        ₱{order.total.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                      </p>
                    </div>
                    {order.orderStatus === 'pending' && order.paymentStatus !== 'paid' && (
                      <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2">
                        {order.paymentMethod !== 'cod' && (
                          <button
                            type="button"
                            disabled={busyOrderId === order.id}
                            onClick={() => handleRetryPayment(order)}
                            className="px-3 py-1.5 rounded-lg bg-[#B86544] hover:bg-[#a05537] text-white text-[11px] font-semibold disabled:opacity-50"
                          >
                            Retry Payment
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyOrderId === order.id}
                          onClick={() => handleCancelOrder(order)}
                          className="px-3 py-1.5 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 text-[11px] font-semibold disabled:opacity-50"
                        >
                          {busyOrderId === order.id ? 'Cancelling...' : 'Cancel Order'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5 text-xs">
                  {order.items.map((item, idx) => (
                    <div key={idx} className="flex justify-between text-stone-700">
                      <span>
                        {item.productName} ({item.variant}) × {item.qty}
                      </span>
                      <span className="font-semibold">
                        ₱{(item.price * item.qty).toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  ))}
                </div>

                {order.orderStatus === 'rejected' && order.rejectionReason && (
                  <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-red-700">
                    <strong>Rejection reason:</strong> {order.rejectionReason}
                    {order.refundFlagged && ' (Flagged for refund)'}
                  </div>
                )}

                {order.trackingNumber && (
                  <div className="text-xs text-stone-500">
                    Courier: <strong className="text-[#221C1A]">{order.courier}</strong> · Tracking:{' '}
                    <span className="font-mono font-semibold text-[#221C1A]">
                      {order.trackingNumber}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </main>
    </div>
  );
}

export default MyOrders;
