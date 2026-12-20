import { useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Smartphone, Wallet, Banknote, QrCode } from 'lucide-react';
import { Navbar } from '@/components/Navbar';
import { PH_LOCATIONS } from '@/lib/phLocations';
import { createOnlineOrder } from '@/lib/orderService';
import { createPayMongoCheckoutSession } from '@/lib/paymongoService';
import { useCart } from '@/context/CartContext';
import { useCustomerAuth } from '@/context/CustomerAuthContext';

export function Checkout() {
  const { items, totalPrice, totalItems, clearCart } = useCart();
  const { customer } = useCustomerAuth();
  const navigate = useNavigate();

  // Form State
  const [formData, setFormData] = useState({
    fullName: customer?.name || '',
    email: customer?.email || '',
    phone: customer?.phone || '',
    address: '',
    province: 'Metro Manila',
    city: 'Taguig',
    barangay: 'Fort Bonifacio',
    postalCode: '1634',
    notes: '',
  });

  const [selectedPayment, setSelectedPayment] = useState<'' | 'gcash' | 'maya' | 'qrph' | 'cod'>('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [isSubmitting, setIsSubmitting] = useState(false);

  const validate = () => {
    const errs: Record<string, string> = {};
    if (!formData.fullName.trim()) errs.fullName = 'Full name is required';
    if (!formData.email.trim()) errs.email = 'Email address is required';
    if (!formData.phone.trim()) errs.phone = 'Phone number is required';
    if (!formData.address.trim()) errs.address = 'Delivery address is required';
    if (!formData.province.trim()) errs.province = 'Province is required';
    if (!formData.city.trim()) errs.city = 'City / Municipality is required';
    if (!formData.barangay.trim()) errs.barangay = 'Barangay is required';

    if (!selectedPayment) {
      errs.paymentMethod = 'Please select a payment method';
    }

    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validate() || !selectedPayment) return;

    setIsSubmitting(true);
    try {
      const generatedOrderId = `SC-${Math.floor(100000 + Math.random() * 900000)}`;
      const fullAddress = `${formData.address}, ${formData.barangay ? formData.barangay + ', ' : ''}${formData.city}${formData.province ? ', ' + formData.province : ''}`;
      const orderItems = items.map((i) => ({
        productId: i.productId,
        productName: i.productName,
        variantId: i.variantId,
        variant: i.variantLabel || 'Standard',
        qty: i.quantity,
        price: i.price,
      }));

      // Keep Cash on Delivery unchanged
      if (selectedPayment === 'cod') {
        const orderRes = createOnlineOrder({
          id: generatedOrderId,
          customerId: customer?.id || `cust-${Date.now()}`,
          customerName: formData.fullName.trim(),
          items: orderItems,
          subtotal: totalPrice,
          total: totalPrice,
          paymentMethod: 'cod',
          paymentStatus: 'pending',
          paymentReference: null,
          amountPaid: null,
          paidAt: null,
          orderType: 'online',
          gcashRef: '',
          deliveryAddress: fullAddress,
          courier: 'J&T Express',
          trackingNumber: '',
          createdAt: new Date().toISOString(),
        });

        if (orderRes.ok === false) {
          setErrors((prev) => ({ ...prev, submit: orderRes.error }));
          return;
        }

        // Persist COD order in Supabase so Owner/Admin Incoming Orders sees it across devices
        if (typeof fetch === 'function') {
          try {
            await fetch('/api/orders-sync', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                orderId: generatedOrderId,
                customerId: customer?.id || orderRes.order.customerId,
                customerName: formData.fullName.trim(),
                customerEmail: formData.email.trim(),
                customerPhone: formData.phone.trim(),
                items: orderItems,
                subtotal: totalPrice,
                total: totalPrice,
                deliveryAddress: fullAddress,
                city: formData.city,
                postalCode: formData.postalCode,
                courier: 'J&T Express',
                paymentMethod: 'Cash on Delivery',
                paymentStatus: 'pending',
              }),
            });
          } catch {
            // Non-blocking fallback
          }
        }

        clearCart();
        navigate(`/payment/success?orderId=${encodeURIComponent(generatedOrderId)}`, {
          replace: true,
        });
        return;
      }

      // Online payment (GCash, Maya, QR Ph): create order + PayMongo session on server
      const session = await createPayMongoCheckoutSession({
        orderId: generatedOrderId,
        paymentMethod: selectedPayment,
        items: orderItems,
        customerId: customer?.id || `cust-${Date.now()}`,
        customerName: formData.fullName.trim(),
        customerEmail: formData.email.trim(),
        customerPhone: formData.phone.trim(),
        deliveryAddress: fullAddress,
        city: formData.city,
        postalCode: formData.postalCode,
        courier: 'J&T Express',
      });

      if (!session.ok) {
        setErrors((prev) => ({
          ...prev,
          submit: session.error || 'Failed to start PayMongo checkout.',
        }));
        return;
      }

      // Mirror in local state for My Orders / PaymentSuccess UI
      createOnlineOrder({
        id: session.orderId || generatedOrderId,
        customerId: customer?.id || `cust-${Date.now()}`,
        customerName: formData.fullName.trim(),
        items: orderItems,
        subtotal: totalPrice,
        total: totalPrice,
        paymentMethod: selectedPayment,
        paymentStatus: 'unpaid',
        paymentReference: session.sessionId || null,
        amountPaid: null,
        paidAt: null,
        orderType: 'online',
        gcashRef: '',
        deliveryAddress: fullAddress,
        courier: 'J&T Express',
        trackingNumber: '',
        createdAt: new Date().toISOString(),
      });

      clearCart();

      if (session.mockMode) {
        navigate(session.checkoutUrl, { replace: true });
      } else {
        window.location.href = session.checkoutUrl;
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (items.length === 0) {
    return (
      <div className="min-h-screen bg-[#FAF7F2] text-[#221C1A] flex flex-col font-sans">
        <Navbar />
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center max-w-sm mx-auto">
          <h2 className="text-xl font-serif font-bold text-[#221C1A]">No items to checkout</h2>
          <p className="text-stone-500 mt-2 text-xs">
            Your shopping bag is currently empty.
          </p>
          <Link
            to="/shop"
            className="mt-6 px-6 py-2.5 bg-[#B86544] text-white text-xs font-semibold rounded-lg hover:bg-[#a05537]"
          >
            Explore Collection
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF7F2] text-[#221C1A] flex flex-col font-sans">
      <Navbar />

      <main className="flex-1 max-w-7xl mx-auto w-full px-4 sm:px-6 lg:px-8 py-10">
        <h1 className="text-3xl font-serif font-bold text-[#221C1A] mb-2">
          Checkout
        </h1>
        <p className="text-xs text-stone-500 mb-8">
          Complete delivery information and choose your payment method.
        </p>

        <form onSubmit={handlePlaceOrder} className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          {/* Left Column */}
          <div className="lg:col-span-2 space-y-6">
            
            {/* Step 1: Delivery Details */}
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-6 sm:p-8 shadow-sm">
              <div className="flex items-center gap-3 mb-6 pb-4 border-b border-stone-100">
                <span className="w-6 h-6 rounded-full bg-[#B86544] text-white flex items-center justify-center font-bold text-xs">
                  1
                </span>
                <h2 className="text-base font-bold text-[#221C1A]">Delivery Information</h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    value={formData.fullName}
                    onChange={(e) => setFormData({ ...formData, fullName: e.target.value })}
                    className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544] ${
                      errors.fullName ? 'border-red-500 bg-red-50' : 'border-[#EBE5DF]'
                    }`}
                    placeholder="Recipient Name"
                  />
                  {errors.fullName && <p className="text-red-600 text-[11px] mt-1">{errors.fullName}</p>}
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                    Contact Phone *
                  </label>
                  <input
                    type="tel"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544] ${
                      errors.phone ? 'border-red-500 bg-red-50' : 'border-[#EBE5DF]'
                    }`}
                    placeholder="0917-XXX-XXXX"
                  />
                  {errors.phone && <p className="text-red-600 text-[11px] mt-1">{errors.phone}</p>}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                    Email Address *
                  </label>
                  <input
                    type="email"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544] ${
                      errors.email ? 'border-red-500 bg-red-50' : 'border-[#EBE5DF]'
                    }`}
                    placeholder="your@email.com"
                  />
                  {errors.email && <p className="text-red-600 text-[11px] mt-1">{errors.email}</p>}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                    Delivery Address *
                  </label>
                  <textarea
                    rows={2}
                    value={formData.address}
                    onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                    className={`w-full px-3.5 py-2 rounded-xl border text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544] ${
                      errors.address ? 'border-red-500 bg-red-50' : 'border-[#EBE5DF]'
                    }`}
                    placeholder="Street, Building, Unit Number"
                  />
                  {errors.address && <p className="text-red-600 text-[11px] mt-1">{errors.address}</p>}
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                    Province *
                  </label>
                  <select
                    value={formData.province}
                    onChange={(e) => {
                      const province = e.target.value;
                      setFormData({
                        ...formData,
                        province,
                        city: '',
                        barangay: '',
                      });
                    }}
                    className={`w-full px-3.5 py-2 rounded-xl border text-xs bg-white focus:outline-none focus:ring-1 focus:ring-[#B86544] ${
                      errors.province ? 'border-red-500 bg-red-50' : 'border-[#EBE5DF]'
                    }`}
                  >
                    <option value="">Select Province</option>
                    {Object.keys(PH_LOCATIONS).map((prov) => (
                      <option key={prov} value={prov}>
                        {prov}
                      </option>
                    ))}
                  </select>
                  {errors.province && <p className="text-red-600 text-[11px] mt-1">{errors.province}</p>}
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                    City / Municipality *
                  </label>
                  <select
                    value={formData.city}
                    disabled={!formData.province}
                    onChange={(e) => {
                      const city = e.target.value;
                      setFormData({
                        ...formData,
                        city,
                        barangay: '',
                      });
                    }}
                    className={`w-full px-3.5 py-2 rounded-xl border text-xs bg-white focus:outline-none focus:ring-1 focus:ring-[#B86544] disabled:bg-stone-100 disabled:text-stone-400 ${
                      errors.city ? 'border-red-500 bg-red-50' : 'border-[#EBE5DF]'
                    }`}
                  >
                    <option value="">Select City / Municipality</option>
                    {formData.province &&
                      Object.keys(PH_LOCATIONS[formData.province] || {}).map((city) => (
                        <option key={city} value={city}>
                          {city}
                        </option>
                      ))}
                  </select>
                  {errors.city && <p className="text-red-600 text-[11px] mt-1">{errors.city}</p>}
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                    Barangay *
                  </label>
                  <select
                    value={formData.barangay}
                    disabled={!formData.city}
                    onChange={(e) => setFormData({ ...formData, barangay: e.target.value })}
                    className={`w-full px-3.5 py-2 rounded-xl border text-xs bg-white focus:outline-none focus:ring-1 focus:ring-[#B86544] disabled:bg-stone-100 disabled:text-stone-400 ${
                      errors.barangay ? 'border-red-500 bg-red-50' : 'border-[#EBE5DF]'
                    }`}
                  >
                    <option value="">Select Barangay</option>
                    {formData.province &&
                      formData.city &&
                      (PH_LOCATIONS[formData.province]?.[formData.city] || []).map((brgy) => (
                        <option key={brgy} value={brgy}>
                          {brgy}
                        </option>
                      ))}
                  </select>
                  {errors.barangay && <p className="text-red-600 text-[11px] mt-1">{errors.barangay}</p>}
                </div>

                <div>
                  <label className="block text-[11px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                    Postal Code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    value={formData.postalCode}
                    onChange={(e) =>
                      setFormData({
                        ...formData,
                        postalCode: e.target.value.replace(/\D/g, '').slice(0, 4),
                      })
                    }
                    className="w-full px-3.5 py-2 rounded-xl border border-[#EBE5DF] text-xs focus:outline-none focus:ring-1 focus:ring-[#B86544]"
                    placeholder="1000"
                  />
                </div>
              </div>
            </div>

            {/* Step 2: Payment Method */}
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-6 sm:p-8 shadow-sm">
              <div className="flex items-center gap-3 mb-6 pb-4 border-b border-stone-100">
                <span className="w-6 h-6 rounded-full bg-[#B86544] text-white flex items-center justify-center font-bold text-xs">
                  2
                </span>
                <div className="flex-1 flex items-center justify-between">
                  <h2 className="text-base font-bold text-[#221C1A]">Payment Method</h2>
                  <span className="text-[11px] text-stone-500 font-medium">
                    Select one option
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {[
                  {
                    id: 'gcash' as const,
                    label: 'GCash',
                    subtitle: 'Pay online via PayMongo',
                    Icon: Smartphone,
                  },
                  {
                    id: 'maya' as const,
                    label: 'Maya',
                    subtitle: 'Pay online via PayMongo',
                    Icon: Wallet,
                  },
                  {
                    id: 'qrph' as const,
                    label: 'QR Ph',
                    subtitle: 'Scan & pay via PayMongo',
                    Icon: QrCode,
                  },
                  {
                    id: 'cod' as const,
                    label: 'Cash on Delivery',
                    subtitle: 'Pay cash when delivered',
                    Icon: Banknote,
                  },
                ].map(({ id, label, subtitle, Icon }) => {
                  const isSelected = selectedPayment === id;
                  return (
                    <label
                      key={id}
                      className={`cursor-pointer rounded-xl border p-4 flex flex-col gap-2 transition-all ${
                        isSelected
                          ? 'border-[#B86544] bg-[#FAF7F2] ring-1 ring-[#B86544]'
                          : 'border-[#EBE5DF] bg-white hover:border-[#C88A75]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="w-9 h-9 rounded-lg bg-[#FAF7F2] border border-[#EBE5DF] flex items-center justify-center text-[#B86544]">
                          <Icon className="w-4 h-4" />
                        </div>
                        <input
                          type="radio"
                          name="paymentMethod"
                          value={id}
                          checked={isSelected}
                          onChange={() => {
                            setSelectedPayment(id);
                            if (errors.paymentMethod) {
                              const nextErrs = { ...errors };
                              delete nextErrs.paymentMethod;
                              setErrors(nextErrs);
                            }
                          }}
                          className="accent-[#B86544]"
                        />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-[#221C1A]">{label}</p>
                        <p className="text-[11px] text-stone-500 mt-0.5">{subtitle}</p>
                      </div>
                    </label>
                  );
                })}
              </div>

              {errors.paymentMethod && (
                <p className="text-red-600 text-[11px] mt-3 font-medium">{errors.paymentMethod}</p>
              )}
            </div>

          </div>

          {/* Right Column: Order Summary */}
          <div className="lg:col-span-1">
            <div className="bg-white rounded-2xl border border-[#EBE5DF] p-6 sticky top-28 shadow-sm">
              <h2 className="text-base font-bold text-[#221C1A] pb-3 border-b border-stone-100">
                Order Review ({totalItems})
              </h2>

              <div className="mt-4 max-h-60 overflow-y-auto space-y-3 pr-1 divide-y divide-stone-100">
                {items.map((item) => (
                  <div key={`${item.productId}-${item.variantId || 'base'}`} className="pt-2 flex items-center gap-3">
                    <img
                      src={item.productImage}
                      alt={item.productName}
                      className="w-10 h-10 rounded-md object-contain border border-stone-100 flex-shrink-0"
                    />
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-[#221C1A] truncate">{item.productName}</p>
                      {item.variantLabel && (
                        <p className="text-[10px] text-[#B86544]">{item.variantLabel}</p>
                      )}
                      <p className="text-[10px] text-stone-400">Qty: {item.quantity}</p>
                    </div>
                    <span className="text-xs font-bold text-[#221C1A]">
                      ₱{(item.price * item.quantity).toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                ))}
              </div>

              <div className="mt-6 pt-4 border-t border-[#EBE5DF] space-y-2 text-xs text-stone-600">
                <div className="flex justify-between">
                  <span>Subtotal</span>
                  <span className="font-bold text-[#221C1A]">
                    ₱{totalPrice.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Shipping</span>
                  <span className="text-emerald-700 font-semibold">FREE</span>
                </div>
                <div className="border-t border-stone-100 pt-3 flex justify-between items-baseline">
                  <span className="font-bold text-sm text-[#221C1A]">Total Due</span>
                  <span className="text-xl font-extrabold text-[#221C1A]">
                    ₱{totalPrice.toLocaleString('en-PH', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              {errors.submit && (
                <p className="mt-4 text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-xl p-3">
                  {errors.submit}
                </p>
              )}

              <button
                type="submit"
                disabled={isSubmitting}
                className="mt-6 w-full py-3.5 bg-[#B86544] hover:bg-[#a05537] text-white text-xs font-bold rounded-xl shadow-sm transition-all flex items-center justify-center gap-2 disabled:opacity-50"
              >
                {isSubmitting
                  ? 'Processing Order...'
                  : selectedPayment === 'gcash'
                    ? 'Proceed to GCash'
                    : selectedPayment === 'maya'
                      ? 'Proceed to Maya'
                      : selectedPayment === 'cod'
                        ? 'Place Order (Cash on Delivery)'
                        : 'Place Order'}
              </button>
            </div>
          </div>
        </form>
      </main>

      <footer className="mt-auto bg-[#1F1816] text-[#E8DFD8] border-t border-stone-800 py-8 px-4 text-center text-xs text-stone-400">
        <p>© 2026 Strand &amp; Co., a JACOH Corp company. All rights reserved.</p>
      </footer>
    </div>
  );
}

export default Checkout;
