import {
  getPayMongoAuthHeader,
  getSupabaseAdmin,
  restoreOrderStock,
} from './_lib/paymongoServer';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase service role is not configured.' });
  }

  const { orderId, customerId } = req.body || {};
  if (!orderId || !customerId) {
    return res.status(400).json({ error: 'orderId and customerId are required.' });
  }

  const { data: order, error } = await supabase
    .from('orders')
    .select('id, customer_id, items, status, payment_status, paymongo_checkout_id')
    .eq('id', String(orderId))
    .maybeSingle();

  if (error || !order) {
    return res.status(404).json({ error: 'Order not found.' });
  }

  if (order.customer_id !== String(customerId)) {
    return res.status(403).json({ error: 'You do not have permission to cancel this order.' });
  }

  if (order.payment_status === 'paid') {
    return res.status(400).json({ error: 'Paid orders cannot be cancelled.' });
  }

  if (order.status === 'cancelled') {
    return res.status(200).json({ ok: true, alreadyCancelled: true });
  }

  // If online order has a PayMongo checkout ID, check status and expire it first
  const checkoutId = order.paymongo_checkout_id;
  if (checkoutId) {
    const secretKey = process.env.PAYMONGO_SECRET_KEY;
    if (!secretKey || !secretKey.trim()) {
      return res.status(503).json({ error: 'PayMongo secret key is not configured.' });
    }

    const authHeader = getPayMongoAuthHeader(secretKey);

    // 1. Check current PayMongo session status
    const checkRes = await fetch(
      `https://api.paymongo.com/v1/checkout_sessions/${encodeURIComponent(checkoutId)}`,
      { headers: { Authorization: authHeader } }
    );
    if (checkRes.ok) {
      const checkJson = await checkRes.json();
      const attrs = checkJson?.data?.attributes || {};
      const payments: any[] = attrs.payments || [];
      const intentStatus = String(attrs.payment_intent?.attributes?.status || '').toLowerCase();
      const hasPaid = payments.some((p) => p?.attributes?.status === 'paid');
      const isProcessing =
        intentStatus === 'processing' ||
        payments.some((p) => p?.attributes?.status === 'pending');

      if (hasPaid || intentStatus === 'succeeded') {
        return res.status(400).json({
          error: 'Payment has already been completed for this order and cannot be cancelled.',
        });
      }
      if (isProcessing) {
        return res.status(400).json({
          error: 'A payment is currently processing for this order. Please wait for confirmation.',
        });
      }

      // 2. Expire the PayMongo checkout session if still active
      if (attrs.status === 'active') {
        const expireRes = await fetch(
          `https://api.paymongo.com/v1/checkout_sessions/${encodeURIComponent(checkoutId)}/expire`,
          { method: 'POST', headers: { Authorization: authHeader } }
        );
        if (!expireRes.ok) {
          const expireJson = await expireRes.json().catch(() => ({}));
          return res.status(502).json({
            error:
              expireJson?.errors?.[0]?.detail ||
              'Failed to expire PayMongo checkout session before cancelling.',
          });
        }
      }
    }
  }

  // Cancel order and restore stock once
  const { data: updatedRows, error: updateErr } = await supabase
    .from('orders')
    .update({ status: 'cancelled', payment_status: 'cancelled' })
    .eq('id', order.id)
    .neq('status', 'cancelled')
    .select('id');

  if (updateErr) {
    return res.status(500).json({ error: updateErr.message });
  }

  if (updatedRows && updatedRows.length > 0) {
    await restoreOrderStock(supabase, Array.isArray(order.items) ? order.items : []);
  }

  return res.status(200).json({ ok: true });
}
