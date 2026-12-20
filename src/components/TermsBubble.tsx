import { useEffect, useState } from 'react';
import { FileText, X } from 'lucide-react';

export function TermsBubble() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label="Open Terms and Conditions"
        className="fixed bottom-3 left-3 sm:bottom-5 sm:left-5 z-40 inline-flex items-center gap-1.5 sm:gap-2 px-2.5 py-2 sm:px-3.5 sm:py-2.5 rounded-full bg-white/95 backdrop-blur-sm border border-[#EBE5DF] shadow-md hover:shadow-lg hover:border-[#B86544] text-[11px] sm:text-xs font-semibold text-[#221C1A] transition-all"
      >
        <FileText className="w-3.5 h-3.5 text-[#B86544]" aria-hidden="true" />
        <span className="hidden sm:inline">Terms &amp; Conditions</span>
        <span className="sm:hidden">Terms</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="terms-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 py-6"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-white rounded-2xl border border-[#EBE5DF] shadow-xl overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-[#EBE5DF] bg-[#FAF7F2] flex items-center justify-between">
              <div>
                <h2 id="terms-modal-title" className="text-lg font-serif font-bold text-[#221C1A]">
                  Terms &amp; Conditions
                </h2>
                <p className="text-[11px] text-[#6B5D54]">
                  Strand &amp; Co. — A Jacoh Corp Company
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Terms and Conditions"
                className="p-1.5 rounded-lg text-stone-500 hover:text-[#221C1A] hover:bg-white transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4 text-xs text-[#4A403A] leading-relaxed">
              <section className="space-y-1">
                <h3 className="font-bold text-[#221C1A]">1. Orders &amp; Pricing</h3>
                <p>
                  All prices are listed in Philippine Pesos (₱ PHP). Product availability and stock
                  counts are updated regularly; orders are subject to confirmation and stock
                  availability at the time of acceptance.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="font-bold text-[#221C1A]">2. Payments</h3>
                <p>
                  We accept GCash, Maya, and Cash on Delivery (COD) for online orders. Online
                  payments are processed through our configured payment gateway, and COD orders are
                  settled upon delivery.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="font-bold text-[#221C1A]">3. Cancellations &amp; Refunds</h3>
                <p>
                  Orders may only be cancelled while in Placed or Packed status prior to shipment.
                  Approved refunds are issued for eligible delivered or paid cancelled orders in
                  accordance with store policy.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="font-bold text-[#221C1A]">4. Account Security</h3>
                <p>
                  You are responsible for keeping your account password and security question
                  answers confidential. Repeated failed sign-in attempts may trigger a temporary
                  security lockout to protect your account.
                </p>
              </section>

              <section className="space-y-1">
                <h3 className="font-bold text-[#221C1A]">5. Privacy &amp; Data Use</h3>
                <p>
                  Customer details (name, email, mobile number, and delivery address) are used
                  solely to fulfill orders, manage your account, and provide customer support.
                </p>
              </section>
            </div>

            <div className="px-6 py-3.5 border-t border-[#EBE5DF] bg-[#FAF7F2] flex justify-end">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="px-5 py-2 rounded-xl bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-bold transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default TermsBubble;
