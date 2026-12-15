import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Clock } from 'lucide-react';
import { Navbar } from '@/components/Navbar';
import {
  formatPaymentMethodLabel,
  getOnlineOrderById,
  ManagedOrder,
} from '@/lib/orderService';
import { verifyPayMongoPaymentStatus } from '@/lib/paymongoService';

export function PaymentSuccess() {
  const [searchParams] = useSearchParams();
  const orderId = searchParams.get('orderId') || '';

  const [order, setOrder] = useState<ManagedOrder | undefined>(() =>
    getOnlineOrderById(orderId)
  );
  const isCod = order?.paymentMethod === 'cod';
  const [serverPaid, setServerPaid] = useState(Boolean(order?.paymentStatus === 'paid'));
  const [checking, setChecking] = useState(!isCod && Boolean(orderId));

  useEffect(() => {
    if (!orderId || isCod) {
      setChecking(false);
      return;
    }

    let active = true;
    const pollStatus = async () => {
      const res = await verifyPayMongoPaymentStatus(orderId);
      if (!active) return;
      if (res.order) setOrder(res.order);
      if (res.paid) {
        setServerPaid(true);
        setChecking(false);
      } else {
        setChecking(false);
      }
    };

    void pollStatus();
    const timer = window.setInterval(() => {
      if (!serverPaid) void pollStatus();
    }, 3000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [orderId, isCod, serverPaid]);

  const isPaid = serverPaid || order?.paymentStatus === 'paid';

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#221C1A] flex flex-col font-sans">
      <Navbar />

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="bg-white rounded-2xl border border-[#EBE5DF] shadow-sm p-8 w-full max-w-md text-center">
          {isPaid ? (
            <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto mb-3" />
          ) : (
            <Clock className="w-12 h-12 text-[#B86544] mx-auto mb-3" />
          )}

          <h1 className="text-2xl font-serif font-bold text-[#221C1A]">
            {isCod
              ? 'Order Confirmed'
              : isPaid
                ? 'Payment Successful'
                : checking
                  ? 'Checking Payment...'
                  : 'Waiting for Confirmation'}
          </h1>

          <p className="text-xs text-stone-500 mt-1.5">
            {isCod
              ? 'Your Cash on Delivery order has been placed. Please prepare exact cash upon delivery.'
              : isPaid
                ? 'Your payment has been confirmed by PayMongo.'
                : 'Waiting for confirmation from PayMongo webhook. Your order will automatically update to Paid once confirmed.'}
          </p>

          {order ? (
            <div className="mt-6 bg-[#FAF7F2] p-4 rounded-xl text-left border border-[#EBE5DF] space-y-2.5 text-xs">
              <div className="flex justify-between">
                <span className="text-stone-500">Order Number</span>
                <span className="font-mono font-bold text-[#221C1A]">{order.id}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-500">Amount</span>
                <span className="font-bold text-[#B86544]">
                  ₱{order.total.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-500">Payment Method</span>
                <span className="font-semibold text-[#221C1A]">
                  {formatPaymentMethodLabel(order.paymentMethod)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-500">Payment Status</span>
                <span
                  className={`font-semibold px-2 py-0.5 rounded-full text-[11px] uppercase ${
                    isPaid
                      ? 'bg-emerald-100 text-emerald-700'
                      : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {isPaid ? 'paid' : order.paymentStatus}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-stone-500">Reference Number</span>
                <span className="font-mono font-semibold text-[#221C1A]">
                  {order.paymentReference || (isCod ? 'Pay on delivery' : 'Pending')}
                </span>
              </div>
            </div>
          ) : (
            <div className="mt-6 bg-[#FAF7F2] p-4 rounded-xl border border-[#EBE5DF] text-xs text-stone-500">
              Order ID: <span className="font-mono font-bold text-[#221C1A]">{orderId || 'N/A'}</span>
            </div>
          )}

          <div className="mt-6 space-y-2.5">
            <Link
              to="/orders"
              className="inline-block w-full py-3 bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-bold rounded-xl transition-colors"
            >
              View My Orders
            </Link>
            <Link
              to="/shop"
              className="inline-block w-full py-2.5 border border-[#EBE5DF] text-[#221C1A] hover:border-[#B86544] text-xs font-semibold rounded-xl transition-colors"
            >
              Continue Shopping
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}

export default PaymentSuccess;
