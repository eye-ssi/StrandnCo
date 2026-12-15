import {
  getPayMongoAuthHeader,
  getSupabaseAdmin,
  restoreOrderStock,
} from './_lib/paymongoServer';

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const cronSecret = process.env.CRON_SECRET;
  const authHeader = String(req.headers['authorization'] || '');
  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  if (!secretKey || !secretKey.trim()) {
    return res.status(503).json({ error: 'PayMongo secret key is not configured.' });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase service role is not configured.' });
  }

  const cutoffIso = new Date(Date.now() - 30 * 60 * 1000).toISOString();

  // Only unpaid online orders older than 30 mins WITH a paymongo_checkout_id (never COD or old orders without checkout id)
  const { data: staleOrders, error } = await supabase
    .from('orders')
    .select('id, items, payment_method, payment_status, status, paymongo_checkout_id')
    .eq('payment_status', 'unpaid')
    .not('paymongo_checkout_id', 'is', null)
    .neq('payment_method', 'COD')
    .neq('status', 'cancelled')
    .lt('created_at', cutoffIso)
    .limit(50);

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  const paymongoAuth = getPayMongoAuthHeader(secretKey);
  let expiredCount = 0;
  let skippedCount = 0;

  for (const order of staleOrders || []) {
    const checkoutId = String(order.paymongo_checkout_id || '').trim();
    if (!checkoutId) {
      skippedCount += 1;
      continue;
    }

    try {
      const checkRes = await fetch(
        `https://api.paymongo.com/v1/checkout_sessions/${encodeURIComponent(checkoutId)}`,
        { headers: { Authorization: paymongoAuth } }
      );
      if (!checkRes.ok) {
        skippedCount += 1;
        continue;
      }

      const checkJson = await checkRes.json();
      const attrs = checkJson?.data?.attributes || {};
      const payments: any[] = attrs.payments || [];
      const intentStatus = String(attrs.payment_intent?.attributes?.status || '').toLowerCase();
      const isPaid =
        payments.some((p) => p?.attributes?.status === 'paid') || intentStatus === 'succeeded';
      const isProcessing =
        intentStatus === 'processing' ||
        payments.some((p) => p?.attributes?.status === 'pending');

      if (isPaid || isProcessing) {
        skippedCount += 1;
        continue;
      }

      if (attrs.status === 'active') {
        await fetch(
          `https://api.paymongo.com/v1/checkout_sessions/${encodeURIComponent(checkoutId)}/expire`,
          { method: 'POST', headers: { Authorization: paymongoAuth } }
        );
      }

      const { data: updated } = await supabase
        .from('orders')
        .update({ status: 'cancelled', payment_status: 'expired' })
        .eq('id', order.id)
        .eq('payment_status', 'unpaid')
        .select('id');

      if (updated && updated.length > 0) {
        await restoreOrderStock(supabase, Array.isArray(order.items) ? order.items : []);
        expiredCount += 1;
      }
    } catch {
      skippedCount += 1;
    }
  }

  return res.status(200).json({
    ok: true,
    checked: (staleOrders || []).length,
    expired: expiredCount,
    skipped: skippedCount,
  });
}
