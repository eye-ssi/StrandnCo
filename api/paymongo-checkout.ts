import {
  deductOrderStock,
  getPayMongoAuthHeader,
  getSupabaseAdmin,
  OrderLineItem,
  resolveOrderOrganization,
  restoreOrderStock,
} from './_lib/paymongoServer';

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
      deliveryAddress,
      courier,
      origin,
    } = req.body || {};

    // 1. Verify customer login/identity
    if (!customerId || !customerEmail || !customerName) {
      return res.status(401).json({ error: 'Customer sign-in is required before checkout.' });
    }

    const organizationId = resolveOrderOrganization();
    const safeOrigin =
      typeof origin === 'string' && origin.startsWith('http')
        ? origin
        : `https://${req.headers?.host || 'strandnco.vercel.app'}`;

    let orderId = typeof requestedOrderId === 'string' && requestedOrderId.trim()
      ? requestedOrderId.trim()
      : `SC-${Math.floor(100000 + Math.random() * 900000)}`;
    let authoritativeItems: OrderLineItem[] = [];
    let authoritativeTotal = 0;
    let createdNewOrder = false;

    // 2. Retry payment on existing unpaid order OR create a new order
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
      if (existingOrder.status === 'cancelled' || existingOrder.payment_status === 'cancelled' || existingOrder.payment_status === 'expired') {
        return res.status(400).json({ error: 'Cancelled or expired orders cannot be retried.' });
      }

      authoritativeItems = Array.isArray(existingOrder.items) ? existingOrder.items : [];
      authoritativeTotal = Number(existingOrder.total || 0);
    } else {
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Order items are required.' });
      }

      // Compute authoritative unit prices from public.products (never trust browser prices)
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

      // Deduct stock first
      const stockRes = await deductOrderStock(supabase, authoritativeItems);
      if (stockRes.ok === false) {
        return res.status(400).json({ error: stockRes.error });
      }

      // Create the unpaid order in public.orders
      const { error: insertErr } = await supabase.from('orders').insert({
        id: orderId,
        customer_id: customerId,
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

    // 3. Create PayMongo Checkout Session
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

    // 4. Save checkout ID on the order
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
