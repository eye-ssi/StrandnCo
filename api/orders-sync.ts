import { createClient, SupabaseClient } from '@supabase/supabase-js';

function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export default async function handler(req: any, res: any) {
  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase service role is not configured.' });
  }

  if (req.method === 'GET') {
    if (String(req.query?.resource || '').toLowerCase() === 'suppliers') {
      const { data, error } = await supabase
        .from('suppliers')
        .select(
          'id, name, contact_person, phone, email, address, province, city, barangay, street, zip, inbound_courier, linked_brands, is_test'
        )
        .eq('is_test', false)
        .order('name');

      if (error) {
        return res.status(500).json({ error: error.message });
      }
      return res.status(200).json({ ok: true, suppliers: data || [] });
    }

    const includeSeed = String(req.query?.includeSeed || '').toLowerCase() === 'true';
    const rawLimit = Number(req.query?.limit || (includeSeed ? 2500 : 250));
    const limit = Math.max(1, Math.min(Number.isFinite(rawLimit) ? rawLimit : 250, 3000));

    let query = supabase
      .from('orders')
      .select(
        'id, customer_id, customer_name, items, subtotal, total, status, payment_method, payment_status, gcash_ref, delivery_address, courier, tracking_number, paymongo_checkout_id, amount_paid, paid_at, created_at'
      );

    if (!includeSeed) {
      query = query.not('id', 'ilike', 'SEED-%').not('customer_name', 'ilike', 'SEED-%');
    }

    const { data, error } = await query.order('created_at', { ascending: false }).limit(limit);

    if (error) {
      return res.status(500).json({ error: error.message });
    }
    return res.status(200).json({ ok: true, orders: data || [] });
  }

  if (req.method === 'POST') {
    const {
      orderId,
      customerId,
      customerName,
      customerEmail,
      customerPhone,
      items,
      subtotal,
      total,
      deliveryAddress,
      city,
      postalCode,
      courier,
      paymentMethod,
      paymentStatus,
    } = req.body || {};

    const id =
      typeof orderId === 'string' && orderId.trim()
        ? orderId.trim()
        : `SC-${Math.floor(100000 + Math.random() * 900000)}`;
    const trimmedName = typeof customerName === 'string' ? customerName.trim() : '';

    if (!trimmedName || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ error: 'Customer name and order items are required.' });
    }

    let effectiveCustomerId =
      typeof customerId === 'string' && customerId.trim()
        ? customerId.trim()
        : `cust-${Date.now()}`;
    const normalizedEmail =
      typeof customerEmail === 'string' ? customerEmail.trim().toLowerCase() : '';

    // Ensure customer exists in public.customers without violating customers_email_key
    const { data: existingById } = await supabase
      .from('customers')
      .select('id')
      .eq('id', effectiveCustomerId)
      .maybeSingle();

    if (!existingById) {
      if (normalizedEmail) {
        const { data: existingByEmail } = await supabase
          .from('customers')
          .select('id')
          .ilike('email', normalizedEmail)
          .limit(1)
          .maybeSingle();

        if (existingByEmail?.id) {
          effectiveCustomerId = existingByEmail.id;
        } else {
          await supabase.from('customers').insert({
            id: effectiveCustomerId,
            name: trimmedName,
            email: normalizedEmail,
            phone: typeof customerPhone === 'string' ? customerPhone.trim() : '',
            address: typeof deliveryAddress === 'string' ? deliveryAddress.trim() : '',
            city: typeof city === 'string' ? city.trim() : '',
            postal_code: typeof postalCode === 'string' ? postalCode.trim() : '',
            total_orders: 0,
            total_spent: 0,
            created_at: new Date().toISOString(),
          });
        }
      }
    }

    const { data: existingOrder } = await supabase
      .from('orders')
      .select('id')
      .eq('id', id)
      .maybeSingle();

    if (existingOrder) {
      return res.status(200).json({ ok: true, orderId: id });
    }

    const { error } = await supabase.from('orders').insert({
      id,
      customer_id: effectiveCustomerId,
      customer_name: trimmedName,
      items,
      subtotal: Number(subtotal || total || 0),
      total: Number(total || subtotal || 0),
      status: 'pending',
      payment_method: paymentMethod || 'Cash on Delivery',
      payment_status: paymentStatus || 'pending',
      gcash_ref: '',
      delivery_address: typeof deliveryAddress === 'string' ? deliveryAddress : '',
      courier: typeof courier === 'string' && courier ? courier : 'J&T Express',
      tracking_number: '',
      created_at: new Date().toISOString(),
    });

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    return res.status(200).json({ ok: true, orderId: id });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
