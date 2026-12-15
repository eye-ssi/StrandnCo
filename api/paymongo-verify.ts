import { createClient } from '@supabase/supabase-js';

function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase service role is not configured.' });
  }

  const customerId = String(req.query?.customerId || '').trim();
  const customerEmail = String(req.query?.customerEmail || '').trim().toLowerCase();
  if (customerId) {
    const customerIds = [customerId];
    if (customerEmail) {
      const { data: emailCust } = await supabase
        .from('customers')
        .select('id')
        .ilike('email', customerEmail)
        .limit(1)
        .maybeSingle();
      if (emailCust?.id && !customerIds.includes(emailCust.id)) {
        customerIds.push(emailCust.id);
      }
    }

    const { data: orders, error } = await supabase
      .from('orders')
      .select(
        'id, customer_id, customer_name, items, subtotal, total, status, payment_method, payment_status, paymongo_checkout_id, paymongo_payment_id, paid_at, amount_paid, delivery_address, courier, tracking_number, created_at'
      )
      .in('customer_id', customerIds)
      .order('created_at', { ascending: false })
      .limit(50);

    if (error) {
      return res.status(500).json({ error: error.message });
    }
    return res.status(200).json({ orders: orders || [] });
  }

  const orderId = String(req.query?.orderId || '').trim();
  if (!orderId) {
    return res.status(400).json({ error: 'orderId or customerId is required' });
  }

  const { data: order, error } = await supabase
    .from('orders')
    .select(
      'id, status, payment_method, payment_status, paymongo_checkout_id, paymongo_payment_id, paid_at, amount_paid, total'
    )
    .eq('id', orderId)
    .maybeSingle();

  if (error || !order) {
    return res.status(404).json({ error: 'Order not found.' });
  }

  return res.status(200).json({
    orderId: order.id,
    status: order.status,
    paymentMethod: order.payment_method,
    paymentStatus: order.payment_status,
    paid: order.payment_status === 'paid',
    paymongoCheckoutId: order.paymongo_checkout_id,
    paymongoPaymentId: order.paymongo_payment_id,
    paidAt: order.paid_at,
    amountPaid: order.amount_paid,
    total: order.total,
  });
}
