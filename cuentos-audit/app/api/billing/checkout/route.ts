import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/backend/server';
import { getAdminSql, getRows } from '@/lib/db/admin';

const schema = z.object({ plan: z.enum(['basic', 'family_premium', 'plus_family']) }).strict();
const API_BASE = 'https://app.recurrente.com/api';

export async function POST(request: Request) {
  const secret = process.env.RECURRENTE_SECRET_KEY;
  if (process.env.PAYMENT_PROVIDER !== 'recurrente' || !secret) return NextResponse.json({ error: 'Pagos no configurados' }, { status: 503 });
  const baseUrl = process.env.APP_PUBLIC_URL || process.env.NEXT_PUBLIC_APP_URL;
  if (!baseUrl || (!/^https:\/\//i.test(baseUrl) && process.env.NODE_ENV === 'production')) return NextResponse.json({ error: 'URL pública no configurada correctamente' }, { status: 503 });

  const db = await createClient();
  const { data: auth, error: authError } = await db.auth.getUser();
  if (authError || !auth.user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 });

  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'JSON inválido' }, { status: 400 }); }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: 'Plan inválido' }, { status: 400 });

  const productIds = {
    basic: process.env.RECURRENTE_BASIC_PRODUCT_ID,
    family_premium: process.env.RECURRENTE_FAMILY_PREMIUM_PRODUCT_ID,
    plus_family: process.env.RECURRENTE_PLUS_FAMILY_PRODUCT_ID,
  } as const;
  const productId = productIds[parsed.data.plan];
  if (!productId) return NextResponse.json({ error: 'Producto de suscripción no configurado en Recurrente' }, { status: 503 });

  const sql = getAdminSql();
  const [order] = getRows<{ id: string }>(await sql`
    insert into public.payment_orders(
      user_id,provider,product_code,amount,currency,status,metadata
    )
    values (
      ${auth.user.id}::uuid,'recurrente',${parsed.data.plan},0,'GTQ','pending',
      ${JSON.stringify({ product_id: productId, plan: parsed.data.plan, amount_pending: true })}::jsonb
    )
    returning id
  `);
  if (!order?.id) {
    console.error('recurrente_order_create_failed');
    return NextResponse.json({ error: 'No se pudo iniciar el pago' }, { status: 500 });
  }

  try {
    const response = await fetch(`${API_BASE}/checkouts`, {
      method: 'POST',
      headers: { 'X-SECRET-KEY': secret, 'Content-Type': 'application/json', 'Idempotency-Key': order.id },
      body: JSON.stringify({
        items: [{ product_id: productId, quantity: 1 }],
        metadata: order.id,
        success_url: `${baseUrl}/dashboard?billing=processing`,
        cancel_url: `${baseUrl}/dashboard?billing=cancelled`,
      }),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    const payload = await response.json().catch(() => ({})) as {
      id?: string; checkout_url?: string; total_in_cents?: number; currency?: string; error?: string
    };
    if (!response.ok || !payload.id || !payload.checkout_url) {
      await sql`update public.payment_orders set status='failed',updated_at=now() where id=${order.id}::uuid`;
      console.error('recurrente_checkout_failed', { status: response.status, error: payload.error });
      return NextResponse.json({ error: 'El proveedor no pudo crear el checkout' }, { status: 502 });
    }

    await sql`
      update public.payment_orders
      set external_order_id=${payload.id},
          amount=${typeof payload.total_in_cents === 'number' && payload.total_in_cents >= 0 ? payload.total_in_cents / 100 : 0},
          currency=${payload.currency ?? 'GTQ'},
          metadata=${JSON.stringify({
            app_order_id: order.id,
            product_id: productId,
            plan: parsed.data.plan,
            amount_pending: typeof payload.total_in_cents !== 'number',
          })}::jsonb,
          updated_at=now()
      where id=${order.id}::uuid
    `;
    return NextResponse.json({ url: payload.checkout_url });
  } catch (error) {
    await sql`update public.payment_orders set status='failed',updated_at=now() where id=${order.id}::uuid`;
    console.error('recurrente_checkout_network_error', error instanceof Error ? error.name : 'unknown');
    return NextResponse.json({ error: 'No se pudo conectar con el proveedor de pagos' }, { status: 502 });
  }
}
