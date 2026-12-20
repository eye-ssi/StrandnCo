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
    const { data, error } = await supabase
      .from('customers')
      .select('id, name, email, phone, address, city, postal_code, total_orders, total_spent, created_at')
      .not('id', 'ilike', 'SEED-%')
      .not('name', 'ilike', 'SEED-%')
      .order('created_at', { ascending: false })
      .limit(500);

    if (error) {
      return res.status(500).json({ error: error.message });
    }
    return res.status(200).json({ ok: true, customers: data || [] });
  }

  if (req.method === 'POST') {
    const { id, name, email, phone, address, city, postalCode } = req.body || {};
    const normalizedEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
    const trimmedName = typeof name === 'string' ? name.trim() : '';

    if (!normalizedEmail || !trimmedName) {
      return res.status(400).json({ error: 'Name and email are required.' });
    }

    const { data: existing } = await supabase
      .from('customers')
      .select('id, name, email, phone, address, city, postal_code, created_at')
      .ilike('email', normalizedEmail)
      .limit(1)
      .maybeSingle();

    if (existing) {
      return res.status(200).json({ ok: true, customer: existing });
    }

    const customerId =
      typeof id === 'string' && id.trim()
        ? id.trim()
        : `cust-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const { data: inserted, error } = await supabase
      .from('customers')
      .insert({
        id: customerId,
        name: trimmedName,
        email: normalizedEmail,
        phone: typeof phone === 'string' ? phone.trim() : '',
        address: typeof address === 'string' ? address.trim() : '',
        city: typeof city === 'string' ? city.trim() : '',
        postal_code: typeof postalCode === 'string' ? postalCode.trim() : '',
        total_orders: 0,
        total_spent: 0,
        created_at: new Date().toISOString(),
      })
      .select('id, name, email, phone, address, city, postal_code, created_at')
      .single();

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    return res.status(200).json({ ok: true, customer: inserted });
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
