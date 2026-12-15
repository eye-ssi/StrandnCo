import { createClient } from '@supabase/supabase-js';

function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

const ALLOWED_STATUSES = new Set([
  'pending',
  'accepted',
  'processing',
  'shipped',
  'delivered',
  'completed',
  'rejected',
  'cancelled',
  'refunded',
]);

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(500).json({ error: 'Supabase service role is not configured.' });
  }

  const { orderId, status, courier, trackingNumber } = req.body || {};
  const id = typeof orderId === 'string' ? orderId.trim() : '';
  const nextStatus = typeof status === 'string' ? status.trim().toLowerCase() : '';

  if (!id || !ALLOWED_STATUSES.has(nextStatus)) {
    return res.status(400).json({ error: 'Valid orderId and status are required.' });
  }

  let dbStatus = nextStatus;
  if (dbStatus === 'accepted') dbStatus = 'processing';
  if (dbStatus === 'rejected') dbStatus = 'cancelled';
  if (dbStatus === 'completed') dbStatus = 'delivered';

  const updatePayload: Record<string, any> = { status: dbStatus };
  if (typeof courier === 'string') updatePayload.courier = courier;
  if (typeof trackingNumber === 'string') updatePayload.tracking_number = trackingNumber;

  const { error } = await supabase.from('orders').update(updatePayload).eq('id', id);
  if (error) {
    return res.status(500).json({ error: error.message });
  }

  return res.status(200).json({ ok: true, orderId: id, status: dbStatus });
}
