import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';

function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function verifyPayMongoSignature(
  rawBody: string,
  signatureHeader: string,
  secret: string
): boolean {
  if (!signatureHeader || !secret) return false;

  const parts: Record<string, string> = {};
  for (const part of signatureHeader.split(',')) {
    const idx = part.indexOf('=');
    if (idx > 0) {
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k && v) parts[k] = v;
    }
  }

  const timestamp = parts.t;
  const candidateSigs = [parts.li, parts.te].filter(Boolean);
  if (!timestamp || candidateSigs.length === 0) return false;

  const signedPayload = `${timestamp}.${rawBody}`;
  const expected = crypto.createHmac('sha256', secret).update(signedPayload).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');

  return candidateSigs.some((sig) => {
    try {
      const sigBuf = Buffer.from(sig, 'utf8');
      return (
        sigBuf.length === expectedBuf.length &&
        crypto.timingSafeEqual(sigBuf, expectedBuf)
      );
    } catch {
      return false;
    }
  });
}

export async function POST(request: Request) {
  const webhookSecret = process.env.PAYMONGO_WEBHOOK_SECRET;
  if (!webhookSecret || !webhookSecret.trim()) {
    return Response.json(
      { error: 'PayMongo webhook secret is not configured.' },
      { status: 503 }
    );
  }

  const rawBody = await request.text();
  const sigHeader = String(request.headers.get('paymongo-signature') || '');

  if (!verifyPayMongoSignature(rawBody, sigHeader, webhookSecret)) {
    return Response.json({ error: 'Invalid PayMongo signature.' }, { status: 401 });
  }

  let event: any;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: 'Invalid JSON payload.' }, { status: 400 });
  }

  const eventId = String(event?.data?.id || '');
  const eventType = String(event?.data?.attributes?.type || '');

  if (eventType !== 'checkout_session.payment.paid') {
    return Response.json({ received: true, ignored: eventType }, { status: 200 });
  }

  const sessionResource = event?.data?.attributes?.data;
  const checkoutId = String(sessionResource?.id || '');
  const metadata = sessionResource?.attributes?.metadata || {};
  const orderId = String(metadata.order_id || '');

  if (!orderId || !checkoutId) {
    return Response.json(
      { received: true, ignored: 'Missing order_id or checkoutId' },
      { status: 200 }
    );
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return Response.json(
      { error: 'Supabase service role is not configured.' },
      { status: 500 }
    );
  }

  if (eventId) {
    const { data: existingEvt } = await supabase
      .from('paymongo_webhook_events')
      .select('event_id')
      .eq('event_id', eventId)
      .maybeSingle();

    if (existingEvt) {
      return Response.json({ received: true, duplicate: true }, { status: 200 });
    }
  }

  const { data: order, error: orderErr } = await supabase
    .from('orders')
    .select('id, total, status, payment_status, paymongo_checkout_id')
    .eq('id', orderId)
    .maybeSingle();

  if (orderErr || !order) {
    return Response.json({ received: true, ignored: 'Order not found' }, { status: 200 });
  }

  if (order.paymongo_checkout_id && order.paymongo_checkout_id !== checkoutId) {
    return Response.json({ received: true, ignored: 'Checkout ID mismatch' }, { status: 200 });
  }

  const payments: any[] = sessionResource?.attributes?.payments || [];
  const paidPayment =
    payments.find((p) => p?.attributes?.status === 'paid') || payments[0];
  const paidCentavos = Number(
    paidPayment?.attributes?.amount ??
      sessionResource?.attributes?.payment_intent?.attributes?.amount ??
      0
  );
  const expectedCentavos = Math.round(Number(order.total || 0) * 100);

  if (paidCentavos > 0 && expectedCentavos > 0 && paidCentavos !== expectedCentavos) {
    return Response.json({ received: true, ignored: 'Amount mismatch' }, { status: 200 });
  }

  const paymongoPaymentId = String(
    paidPayment?.id || sessionResource?.attributes?.payment_intent?.id || checkoutId
  );
  const amountPaid = paidCentavos > 0 ? paidCentavos / 100 : Number(order.total || 0);

  if (order.payment_status === 'paid') {
    if (eventId) {
      await supabase
        .from('paymongo_webhook_events')
        .upsert(
          { event_id: eventId, event_type: eventType, order_id: orderId, checkout_id: checkoutId },
          { onConflict: 'event_id' }
        );
    }
    return Response.json({ received: true, duplicate: true }, { status: 200 });
  }

  const nextPaymentStatus =
    order.status === 'cancelled' ||
    order.payment_status === 'cancelled' ||
    order.payment_status === 'expired'
      ? 'needs_refund_review'
      : 'paid';

  await supabase
    .from('orders')
    .update({
      payment_status: nextPaymentStatus,
      paymongo_checkout_id: checkoutId,
      paymongo_payment_id: paymongoPaymentId,
      amount_paid: amountPaid,
      paid_at: new Date().toISOString(),
    })
    .eq('id', orderId)
    .neq('payment_status', 'paid');

  if (eventId) {
    await supabase
      .from('paymongo_webhook_events')
      .upsert(
        { event_id: eventId, event_type: eventType, order_id: orderId, checkout_id: checkoutId },
        { onConflict: 'event_id' }
      );
  }

  return Response.json(
    { received: true, paymentStatus: nextPaymentStatus },
    { status: 200 }
  );
}
