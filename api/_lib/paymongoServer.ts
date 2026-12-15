import { createClient, SupabaseClient } from '@supabase/supabase-js';

export interface OrderLineItem {
  productId: string;
  productName: string;
  variantId?: string;
  variant?: string;
  qty: number;
  price: number;
}

export function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function resolveOrderOrganization(): string {
  // Single-store setup matching existing Cash on Delivery flow (Strand & Co. / JACOH HAIR)
  return 'jacoh-hair';
}

export function getPayMongoAuthHeader(secretKey: string): string {
  return `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`;
}

export async function deductOrderStock(
  supabase: SupabaseClient,
  items: OrderLineItem[]
): Promise<{ ok: true } | { ok: false; error: string }> {
  const productIds = Array.from(new Set(items.map((i) => i.productId).filter(Boolean)));
  if (productIds.length === 0) {
    return { ok: false, error: 'Order has no valid products.' };
  }

  const { data: products, error } = await supabase
    .from('products')
    .select('id, name, stock, variants')
    .in('id', productIds);

  if (error || !products) {
    return { ok: false, error: 'Unable to verify product stock in database.' };
  }

  const productMap = new Map<string, any>(products.map((p) => [p.id, p]));

  // Validate stock for all items first
  for (const item of items) {
    const prod = productMap.get(item.productId);
    if (!prod) {
      return { ok: false, error: `Product "${item.productName}" is no longer available.` };
    }
    const qty = Math.max(1, Number(item.qty || 1));
    const variants: any[] = Array.isArray(prod.variants) ? prod.variants : [];
    if (variants.length > 0) {
      const target =
        variants.find((v) => item.variantId && v.id === item.variantId) ||
        variants.find(
          (v) =>
            item.variant &&
            String(v.label || '').trim().toLowerCase() === item.variant.trim().toLowerCase()
        ) ||
        variants[0];
      const avail = Number(target?.stock || 0);
      if (avail < qty) {
        return {
          ok: false,
          error: `Insufficient stock for ${prod.name} (${target?.label || 'Standard'}): needs ${qty}, only ${avail} left.`,
        };
      }
    } else if (Number(prod.stock || 0) < qty) {
      return {
        ok: false,
        error: `Insufficient stock for ${prod.name}: needs ${qty}, only ${Number(prod.stock || 0)} left.`,
      };
    }
  }

  // Apply stock deductions
  for (const item of items) {
    const prod = productMap.get(item.productId);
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
        stock: Math.max(0, Number(variants[targetIdx].stock || 0) - qty),
      };
      newStock = variants.reduce((sum, v) => sum + Number(v.stock || 0), 0);
    } else {
      newStock = Math.max(0, newStock - qty);
    }

    await supabase
      .from('products')
      .update({ variants, stock: newStock })
      .eq('id', prod.id);

    prod.variants = variants;
    prod.stock = newStock;
  }

  return { ok: true };
}

export async function restoreOrderStock(
  supabase: SupabaseClient,
  items: OrderLineItem[]
): Promise<void> {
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

    await supabase
      .from('products')
      .update({ variants, stock: newStock })
      .eq('id', prod.id);

    prod.variants = variants;
    prod.stock = newStock;
  }
}
