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

  const checkoutId = order.paymongo_checkout_id;
  if (checkoutId) {
    const secretKey = process.env.PAYMONGO_SECRET_KEY;
    if (!secretKey || !secretKey.trim()) {
      return res.status(503).json({ error: 'PayMongo secret key is not configured.' });
    }

    const authHeader = getPayMongoAuthHeader(secretKey);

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

  const { data: updatedRows, error: updateErr } = await supabase
    .from('orders')
    .update({ status: 'cancelled', payment_status: 'cancelled' })
    .eq('id', order.id)
    .neq('status', 'cancelled')
    .select('id');

  if (updateErr) {
    return res.status(500).json({ error: updateErr.message });
  }

  // Only restore stock if the order had already been accepted (pending orders never deducted stock)
  if (updatedRows && updatedRows.length > 0 && order.status !== 'pending') {
    await restoreOrderStock(supabase, Array.isArray(order.items) ? order.items : []);
  }

  return res.status(200).json({ ok: true });
}
