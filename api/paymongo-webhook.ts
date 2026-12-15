import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';

export const config = {
  api: {
    bodyParser: false,
  },
};

function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function readRawBody(req: any): Promise<string> {
  if (typeof req.body === 'string') return req.body;
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');

  const chunks: Buffer[] = [];
  if (!req.readableEnded) {
    for await (const chunk of req) {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk);
    }
  }
  const streamed = Buffer.concat(chunks).toString('utf8');
  if (streamed) return streamed;

  if (req.body && typeof req.body === 'object') {
    return JSON.stringify(req.body);
  }
  return '';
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

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const webhookSecret = process.env.PAYMONGO_WEBHOOK_SECRET;
  if (!webhookSecret || !webhookSecret.trim()) {
    return res.status(503).json({ error: 'PayMongo webhook secret is not configured.' });
  }

  const rawBody = await readRawBody(req);
  const sigHeader = String(req.headers['paymongo-signature'] || '');

  if (!verifyPayMongoSignature(rawBody, sigHeader, webhookSecret)) {
    return res.status(401).json({ error: 'Invalid PayMongo signature.' });
  }

  let event: any;
  try {
    event = JSON.parse(rawBody);
  } catch {
    return res.status(400).json({ error: 'Invalid JSON payload.' });
  }

  const eventId = String(event?.data?.id || '');
  const eventType = String(event?.data?.attributes?.type || '');

  if (eventType !== 'checkout_session.payment.paid') {
    return res.status(200).json({ received: true, ignored: eventType });
  }

  const sessionResource = event?.data?.attributes?.data;
  const checkoutId = String(sessionResource?.id || '');
  const metadata = sessionResource?.attributes?.metadata || {};
  const orderId = String(metadata.order_id || '');

  if (!orderId || !checkoutId) {
    return res.status(200).json({ received: true, ignored: 'Missing order_id or checkoutId' });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase service role is not configured.' });
  }

  if (eventId) {
    const { data: existingEvt } = await supabase
      .from('paymongo_webhook_events')
      .select('event_id')
      .eq('event_id', eventId)
      .maybeSingle();

    if (existingEvt) {
      return res.status(200).json({ received: true, duplicate: true });
    }
  }

  const { data: order, error: orderErr } = await supabase
    .from('orders')
    .select('id, total, status, payment_status, paymongo_checkout_id')
    .eq('id', orderId)
    .maybeSingle();

  if (orderErr || !order) {
    return res.status(200).json({ received: true, ignored: 'Order not found' });
  }

  if (order.paymongo_checkout_id && order.paymongo_checkout_id !== checkoutId) {
    return res.status(200).json({ received: true, ignored: 'Checkout ID mismatch' });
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
    return res.status(200).json({ received: true, ignored: 'Amount mismatch' });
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
    return res.status(200).json({ received: true, duplicate: true });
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

  return res.status(200).json({ received: true, paymentStatus: nextPaymentStatus });
}
