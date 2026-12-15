import { createClient, SupabaseClient } from '@supabase/supabase-js';

function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function getPayMongoAuthHeader(secretKey: string): string {
  return `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`;
}

async function restoreOrderStock(supabase: SupabaseClient, items: any[]): Promise<void> {
  const productIds = Array.from(new Set(items.map((i) => i.productId).filter(Boolean)));
  if (productIds.length === 0) return;

  const { data: products } = await supabase
    .from('products')
    .select('id, stock, variants')
    .in('id', productIds);
  if (!products) return;
  const productMap = new Map<string, any>(products.map((p) => [p.id, p]));

  for (const item of items) {
    const prod = productMap.get(item.productId);
    if (!prod) continue;
    const qty = Math.max(1, Number(item.qty || 1));
    const variants: any[] = Array.isArray(prod.variants) ? [...prod.variants] : [];
    let newStock = Number(prod.stock || 0);

    if (variants.length > 0) {
      const idx = variants.findIndex((v) =>
        item.variantId
          ? v.id === item.variantId
          : item.variant &&
            String(v.label || '').trim().toLowerCase() === item.variant.trim().toLowerCase()
      );
      const targetIdx = idx >= 0 ? idx : 0;
      variants[targetIdx] = {
        ...variants[targetIdx],
        stock: Number(variants[targetIdx].stock || 0) + qty,
      };
      newStock = variants.reduce((sum, v) => sum + Number(v.stock || 0), 0);
    } else {
      newStock += qty;
    }

    await supabase.from('products').update({ variants, stock: newStock }).eq('id', prod.id);
    prod.variants = variants;
    prod.stock = newStock;
  }
}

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
        if (order.status !== 'pending') {
          await restoreOrderStock(supabase, Array.isArray(order.items) ? order.items : []);
        }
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
