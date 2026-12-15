import { useState } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { ShieldAlert, Smartphone, Wallet, CheckCircle2, XCircle } from 'lucide-react';
import { Navbar } from '@/components/Navbar';
import {
  formatPaymentMethodLabel,
  getOnlineOrderById,
  markOrderPaid,
  markOrderPaymentFailed,
} from '@/lib/orderService';

export function PaymentSimulate() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const orderId = searchParams.get('orderId') || '';
  const method = searchParams.get('method') || 'gcash';
  const sessionId = searchParams.get('sessionId') || '';
  const order = getOnlineOrderById(orderId);

  const [processing, setProcessing] = useState(false);

  const handleSimulateSuccess = () => {
    if (!order) return;
    setProcessing(true);
    const mockRef = `MOCK-${Math.floor(10000000 + Math.random() * 90000000)}`;
    markOrderPaid(order.id, mockRef, order.total, 'PayMongo (Test Mode)');
    navigate(
      `/payment/success?orderId=${encodeURIComponent(order.id)}&sessionId=${encodeURIComponent(
        sessionId || mockRef
      )}`,
      { replace: true }
    );
  };

  const handleSimulateFailure = () => {
    if (!order) return;
    setProcessing(true);
    markOrderPaymentFailed(order.id, 'failed', 'PayMongo (Test Mode)');
    navigate(`/payment/failed?orderId=${encodeURIComponent(order.id)}`, { replace: true });
  };

  if (!order) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#221C1A] flex flex-col font-sans">
        <Navbar />
        <main className="flex-1 flex flex-col items-center justify-center p-6 text-center max-w-md mx-auto">
          <h1 className="text-2xl font-serif font-bold">Order Not Found</h1>
          <p className="text-xs text-stone-500 mt-2">
            We couldn&apos;t locate this pending order for payment simulation.
          </p>
          <Link
            to="/shop"
            className="mt-6 px-6 py-2.5 bg-[#B86544] text-white text-xs font-semibold rounded-lg hover:bg-[#a05537]"
          >
            Back to Shop
          </Link>
        </main>
      </div>
    );
  }

  const isMaya = method.toLowerCase() === 'maya';

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#221C1A] flex flex-col font-sans">
      <Navbar />

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="bg-white rounded-2xl border border-[#EBE5DF] shadow-sm p-8 w-full max-w-md">
          {/* TEST MODE Banner */}
          <div className="mb-6 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 flex items-start gap-2.5">
            <ShieldAlert className="w-5 h-5 text-amber-700 flex-shrink-0 mt-0.5" />
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                PayMongo Test Mode — {formatPaymentMethodLabel(method)} Checkout
              </p>
              <p className="text-[11px] text-amber-700 mt-0.5">
                Supports GCash, Maya, and QR Ph authorization in PayMongo Test Mode.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 mb-5">
            <div className="w-11 h-11 rounded-xl bg-[#FAF7F2] border border-[#EBE5DF] flex items-center justify-center text-[#B86544]">
              {isMaya ? <Wallet className="w-5 h-5" /> : <Smartphone className="w-5 h-5" />}
            </div>
            <div>
              <h1 className="text-xl font-serif font-bold text-[#221C1A]">
                {formatPaymentMethodLabel(method)} Test Checkout
              </h1>
              <p className="text-xs text-stone-500">PayMongo Test Mode (GCash, Maya, QR Ph)</p>
            </div>
          </div>

          <div className="bg-[#FAF7F2] rounded-xl border border-[#EBE5DF] p-4 space-y-2 text-xs mb-6">
            <div className="flex justify-between">
              <span className="text-stone-500">Order Number</span>
              <span className="font-mono font-bold text-[#221C1A]">{order.id}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-500">Customer</span>
              <span className="font-semibold text-[#221C1A]">{order.customerName}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-stone-500">Payment Method</span>
              <span className="font-semibold text-[#221C1A]">{formatPaymentMethodLabel(method)}</span>
            </div>
            <div className="flex justify-between pt-2 border-t border-[#EBE5DF] items-baseline">
              <span className="font-bold text-[#221C1A]">Amount Due</span>
              <span className="text-lg font-extrabold text-[#B86544]">
                ₱{order.total.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
              </span>
            </div>
          </div>

          <div className="space-y-3">
            <button
              type="button"
              disabled={processing}
              onClick={handleSimulateSuccess}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              Simulate Success
            </button>

            <button
              type="button"
              disabled={processing}
              onClick={handleSimulateFailure}
              className="w-full py-3 bg-white hover:bg-red-50 text-red-700 border border-red-200 text-xs font-bold rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <XCircle className="w-4 h-4" />
              Simulate Failure
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}

export default PaymentSimulate;
