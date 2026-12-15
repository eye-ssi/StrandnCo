import { getOnlineOrderById, ManagedOrder } from './orderService';

export type OnlinePayMongoMethod = 'gcash' | 'maya' | 'qrph';

export interface CreateCheckoutSessionInput {
  orderId?: string;
  retry?: boolean;
  paymentMethod: OnlinePayMongoMethod;
  items: Array<{
    productId: string;
    productName: string;
    variantId?: string;
    variant: string;
    qty: number;
    price: number;
  }>;
  customerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  deliveryAddress?: string;
  city?: string;
  postalCode?: string;
  courier?: string;
}

export interface CreateCheckoutSessionResult {
  ok: boolean;
  mockMode: boolean;
  orderId: string;
  checkoutUrl: string;
  sessionId: string;
  error?: string;
}

export async function createPayMongoCheckoutSession(
  input: CreateCheckoutSessionInput
): Promise<CreateCheckoutSessionResult> {
  try {
    const res = await fetch('/api/paymongo-checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...input,
        origin: window.location.origin,
      }),
    });

    const rawText = await res.text().catch(() => '');
    let data: any = {};
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      data = {};
    }
    if (res.ok && data?.checkoutUrl) {
      return {
        ok: true,
        mockMode: false,
        orderId: String(data.orderId || input.orderId || ''),
        checkoutUrl: String(data.checkoutUrl),
        sessionId: String(data.sessionId || ''),
      };
    }

    if (res.status !== 404) {
      return {
        ok: false,
        mockMode: false,
        orderId: String(input.orderId || ''),
        checkoutUrl: '',
        sessionId: '',
        error:
          data?.error ||
          `PayMongo checkout error (HTTP ${res.status})${
            rawText && !rawText.trim().startsWith('<') ? `: ${rawText.slice(0, 140)}` : '.'
          }`,
      };
    }
  } catch {
    // Only fall back to local test page if serverless API route is unavailable (e.g. local vite dev)
  }

  const fallbackOrderId = input.orderId || `SC-${Math.floor(100000 + Math.random() * 900000)}`;
  const mockSessionId = `MOCK-CS-${Date.now().toString(36).toUpperCase()}`;
  const checkoutUrl = `/payment/simulate?orderId=${encodeURIComponent(
    fallbackOrderId
  )}&method=${encodeURIComponent(input.paymentMethod)}&sessionId=${encodeURIComponent(
    mockSessionId
  )}`;

  return {
    ok: true,
    mockMode: true,
    orderId: fallbackOrderId,
    checkoutUrl,
    sessionId: mockSessionId,
  };
}

export async function verifyPayMongoPaymentStatus(
  orderId: string
): Promise<{
  paid: boolean;
  paymentStatus: string;
  order?: ManagedOrder;
  paymentReference?: string | null;
}> {
  const localOrder = getOnlineOrderById(orderId);

  try {
    const res = await fetch(`/api/paymongo-verify?orderId=${encodeURIComponent(orderId)}`);
    if (res.ok) {
      const data = await res.json();
      return {
        paid: Boolean(data.paid),
        paymentStatus: String(data.paymentStatus || (data.paid ? 'paid' : 'unpaid')),
        order: localOrder,
        paymentReference: data.paymongoPaymentId ?? null,
      };
    }
  } catch {
    // ignore transient network errors
  }

  return {
    paid: localOrder?.paymentStatus === 'paid',
    paymentStatus: localOrder?.paymentStatus || 'unpaid',
    order: localOrder,
    paymentReference: localOrder?.paymentReference ?? null,
  };
}

export async function cancelPayMongoOrder(
  orderId: string,
  customerId: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/paymongo-cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId, customerId }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: data?.error || 'Unable to cancel this order.' };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Network error while cancelling order.' };
  }
}
