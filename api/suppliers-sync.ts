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

  return res.status(405).json({ error: 'Method not allowed' });
}
