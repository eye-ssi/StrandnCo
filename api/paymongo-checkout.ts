import { createClient, SupabaseClient } from '@supabase/supabase-js';

interface OrderLineItem {
  productId: string;
  productName: string;
  variantId?: string;
  variant?: string;
  qty: number;
  price: number;
}

function getSupabaseAdmin(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function resolveOrderOrganization(): string {
  return 'jacoh-hair';
}

function getPayMongoAuthHeader(secretKey: string): string {
  return `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`;
}

async function deductOrderStock(
  supabase: SupabaseClient,
  items: OrderLineItem[]
): Promise<{ ok: true } | { ok: false; error: string }> {
  const productIds = Array.from(new Set(items.map((i) => i.productId).filter(Boolean)));
  if (productIds.length === 0) return { ok: false, error: 'Order has no valid products.' };

  const { data: products, error } = await supabase
    .from('products')
    .select('id, name, stock, variants')
    .in('id', productIds);

  if (error || !products) return { ok: false, error: 'Unable to verify product stock in database.' };
  const productMap = new Map<string, any>(products.map((p) => [p.id, p]));

  for (const item of items) {
    const prod = productMap.get(item.productId);
    if (!prod) return { ok: false, error: `Product "${item.productName}" is no longer available.` };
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

    await supabase.from('products').update({ variants, stock: newStock }).eq('id', prod.id);
    prod.variants = variants;
    prod.stock = newStock;
  }

  return { ok: true };
}

async function restoreOrderStock(supabase: SupabaseClient, items: OrderLineItem[]): Promise<void> {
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

function formatPaymentMethodName(method: string): string {
  const m = method.trim().toLowerCase();
  if (m === 'paymaya' || m === 'maya') return 'Maya';
  if (m === 'qrph') return 'QR Ph';
  return 'GCash';
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const secretKey = process.env.PAYMONGO_SECRET_KEY;
  if (!secretKey || !secretKey.trim()) {
    return res.status(503).json({
      error: 'PayMongo secret key is not configured on the server.',
    });
  }

  const supabase = getSupabaseAdmin();
  if (!supabase) {
    return res.status(500).json({
      error: 'Supabase service role is not configured on the server.',
    });
  }

  try {
    const {
      orderId: requestedOrderId,
      retry,
      paymentMethod,
      items,
      customerId,
      customerName,
      customerEmail,
      customerPhone,
      deliveryAddress,
      city,
      postalCode,
      courier,
      origin,
    } = req.body || {};

    if (!customerId || !customerEmail || !customerName) {
      return res.status(401).json({ error: 'Customer sign-in is required before checkout.' });
    }

    const organizationId = resolveOrderOrganization();
    const safeOrigin =
      typeof origin === 'string' && origin.startsWith('http')
        ? origin
        : `https://${req.headers?.host || 'strandnco.vercel.app'}`;

    const orderId =
      typeof requestedOrderId === 'string' && requestedOrderId.trim()
        ? requestedOrderId.trim()
        : `SC-${Math.floor(100000 + Math.random() * 900000)}`;
    let authoritativeItems: OrderLineItem[] = [];
    let authoritativeTotal = 0;
    let createdNewOrder = false;

    if (retry && requestedOrderId) {
      const { data: existingOrder, error: fetchErr } = await supabase
        .from('orders')
        .select('id, customer_id, items, total, status, payment_status, paymongo_checkout_id')
        .eq('id', orderId)
        .single();

      if (fetchErr || !existingOrder) {
        return res.status(404).json({ error: 'Order not found for retry.' });
      }
      if (existingOrder.customer_id !== customerId) {
        return res.status(403).json({ error: 'You do not have permission to pay for this order.' });
      }
      if (existingOrder.payment_status === 'paid') {
        return res.status(400).json({ error: 'This order is already paid.' });
      }
      if (
        existingOrder.status === 'cancelled' ||
        existingOrder.payment_status === 'cancelled' ||
        existingOrder.payment_status === 'expired'
      ) {
        return res.status(400).json({ error: 'Cancelled or expired orders cannot be retried.' });
      }

      authoritativeItems = Array.isArray(existingOrder.items) ? existingOrder.items : [];
      authoritativeTotal = Number(existingOrder.total || 0);
    } else {
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Order items are required.' });
      }

      const productIds = Array.from(
        new Set(items.map((i: any) => String(i.productId || '')).filter(Boolean))
      );
      const { data: dbProducts, error: prodErr } = await supabase
        .from('products')
        .select('id, name, price, variants, status')
        .in('id', productIds);

      if (prodErr || !dbProducts) {
        return res.status(500).json({ error: 'Failed to load product prices from database.' });
      }

      const prodMap = new Map<string, any>(dbProducts.map((p) => [p.id, p]));
      for (const rawItem of items) {
        const prod = prodMap.get(String(rawItem.productId || ''));
        if (!prod || String(prod.status || 'active').toLowerCase() === 'inactive') {
          return res.status(400).json({
            error: `Product "${rawItem.productName || rawItem.productId}" is unavailable.`,
          });
        }
        const qty = Math.max(1, Math.floor(Number(rawItem.qty || 1)));
        const variants: any[] = Array.isArray(prod.variants) ? prod.variants : [];
        let unitPrice = Number(prod.price || 0);
        let variantLabel = String(rawItem.variant || 'Standard');
        let variantId = rawItem.variantId ? String(rawItem.variantId) : undefined;

        if (variants.length > 0) {
          const matchedVariant =
            variants.find((v) => variantId && v.id === variantId) ||
            variants.find(
              (v) =>
                variantLabel &&
                String(v.label || '').trim().toLowerCase() === variantLabel.trim().toLowerCase()
            ) ||
            variants[0];
          unitPrice = Number(matchedVariant?.price ?? prod.price ?? 0);
          variantLabel = String(matchedVariant?.label || variantLabel);
          variantId = matchedVariant?.id ? String(matchedVariant.id) : variantId;
        }

        authoritativeTotal += unitPrice * qty;
        authoritativeItems.push({
          productId: prod.id,
          productName: prod.name,
          variantId,
          variant: variantLabel,
          qty,
          price: unitPrice,
        });
      }

      authoritativeTotal = Math.round(authoritativeTotal * 100) / 100;
      if (authoritativeTotal <= 0) {
        return res.status(400).json({ error: 'Invalid order total.' });
      }

      const stockRes = await deductOrderStock(supabase, authoritativeItems);
      if (stockRes.ok === false) {
        return res.status(400).json({ error: stockRes.error });
      }

      const normalizedEmail = String(customerEmail).trim().toLowerCase();
      let effectiveCustomerId = String(customerId);

      // Check if customer already exists by id OR email so we never hit customers_email_key
      const { data: existingById } = await supabase
        .from('customers')
        .select('id')
        .eq('id', effectiveCustomerId)
        .maybeSingle();

      if (!existingById) {
        const { data: existingByEmail } = await supabase
          .from('customers')
          .select('id')
          .ilike('email', normalizedEmail)
          .limit(1)
          .maybeSingle();

        if (existingByEmail?.id) {
          effectiveCustomerId = existingByEmail.id;
        } else {
          const { error: custErr } = await supabase.from('customers').insert({
            id: effectiveCustomerId,
            name: String(customerName).trim(),
            email: normalizedEmail,
            phone: String(customerPhone || ''),
            address: String(deliveryAddress || ''),
            city: String(city || ''),
            postal_code: String(postalCode || ''),
            total_orders: 0,
            total_spent: 0,
            created_at: new Date().toISOString(),
          });

          if (custErr) {
            await restoreOrderStock(supabase, authoritativeItems);
            return res.status(500).json({ error: `Could not sync customer: ${custErr.message}` });
          }
        }
      }

      const { error: insertErr } = await supabase.from('orders').insert({
        id: orderId,
        customer_id: effectiveCustomerId,
        customer_name: String(customerName).trim(),
        items: authoritativeItems,
        subtotal: authoritativeTotal,
        total: authoritativeTotal,
        status: 'pending',
        payment_method: formatPaymentMethodName(String(paymentMethod || 'gcash')),
        payment_status: 'unpaid',
        gcash_ref: '',
        delivery_address: String(deliveryAddress || ''),
        courier: String(courier || 'J&T Express'),
        tracking_number: '',
        created_at: new Date().toISOString(),
      });

      if (insertErr) {
        await restoreOrderStock(supabase, authoritativeItems);
        return res.status(500).json({ error: `Could not create order: ${insertErr.message}` });
      }

      createdNewOrder = true;
    }

    const lineItems = authoritativeItems.map((item) => ({
      currency: 'PHP',
      amount: Math.round(Number(item.price) * 100),
      name: item.variant ? `${item.productName} (${item.variant})` : item.productName,
      quantity: Math.max(1, Number(item.qty || 1)),
    }));

    const payload = {
      data: {
        attributes: {
          billing: {
            name: String(customerName),
            email: String(customerEmail),
          },
          send_email_receipt: false,
          show_description: true,
          show_line_items: true,
          description: `Strand & Co. Order ${orderId}`,
          line_items: lineItems,
          payment_method_types: ['gcash', 'paymaya', 'qrph'],
          success_url: `${safeOrigin}/payment/success?orderId=${encodeURIComponent(orderId)}`,
          cancel_url: `${safeOrigin}/payment/failed?orderId=${encodeURIComponent(orderId)}`,
          metadata: {
            order_id: orderId,
            organization_id: organizationId,
          },
        },
      },
    };

    const paymongoRes = await fetch('https://api.paymongo.com/v1/checkout_sessions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: getPayMongoAuthHeader(secretKey),
      },
      body: JSON.stringify(payload),
    });

    const json = await paymongoRes.json();
    if (!paymongoRes.ok || !json?.data?.attributes?.checkout_url) {
      const errMsg =
        json?.errors?.[0]?.detail || 'Failed to create PayMongo checkout session.';
      if (createdNewOrder) {
        await supabase
          .from('orders')
          .update({ status: 'cancelled', payment_status: 'cancelled' })
          .eq('id', orderId);
        await restoreOrderStock(supabase, authoritativeItems);
      }
      return res.status(502).json({ error: errMsg });
    }

    const sessionId = String(json.data.id);
    const checkoutUrl = String(json.data.attributes.checkout_url);

    await supabase
      .from('orders')
      .update({ paymongo_checkout_id: sessionId })
      .eq('id', orderId);

    return res.status(200).json({
      ok: true,
      orderId,
      sessionId,
      checkoutUrl,
      total: authoritativeTotal,
      items: authoritativeItems,
    });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Internal server error' });
  }
}
