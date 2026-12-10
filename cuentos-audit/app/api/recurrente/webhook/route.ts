import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import { getAdminSql, getRows } from '@/lib/db/admin';

export const runtime = 'nodejs';

function verifySvix(
  rawBody: string,
  secret: string,
  id: string | null,
  timestamp: string | null,
  signatures: string | null,
) {
  if (!id || !timestamp || !signatures || !secret.startsWith('whsec_')) return false;
  const sentAt = Number(timestamp);
  if (!Number.isFinite(sentAt) || Math.abs(Date.now() / 1000 - sentAt) > 300) return false;

  let key: Buffer;
  try { key = Buffer.from(secret.slice('whsec_'.length), 'base64'); }
  catch { return false; }

  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest('base64');
  return signatures.split(' ').some((entry) => {
    const [version, value] = entry.split(',');
    if (version !== 'v1' || !value) return false;
    try {
      const a = Buffer.from(value);
      const b = Buffer.from(expected);
      return a.length === b.length && timingSafeEqual(a, b);
    } catch { return false; }
  });
}

type RecurrenteEvent = {
  id?: string;
  event_type?: string;
  type?: string;
  status?: string;
  created_at?: string;
  checkout?: { id?: string; status?: string };
  subscription?: { id?: string; status?: string };
  metadata?: Record<string, unknown>;
  details?: Record<string, unknown>;
};

type PaidPlanCode = 'basic' | 'family_premium' | 'plus_family';

function normalizePaidPlan(productCode: string): PaidPlanCode | null {
  if (productCode === 'basic') return 'basic';
  if (productCode === 'family_premium' || productCode === 'family') return 'family_premium';
  if (productCode === 'plus_family' || productCode === 'premium') return 'plus_family';
  return null;
}

function legacyPlanType(planCode: PaidPlanCode | 'free'): 'free' | 'family' | 'premium' {
  if (planCode === 'free') return 'free';
  return planCode === 'plus_family' ? 'premium' : 'family';
}

async function refreshPlanFromPaidOrders(
  sql: ReturnType<typeof getAdminSql>,
  userId: string,
) {
  const orders = getRows<Record<string, unknown>>(await sql`
    select product_code
    from public.payment_orders
    where user_id=${userId}::uuid and status='paid'
  `);
  const codes = orders.map((order) => normalizePaidPlan(String(order.product_code))).filter(Boolean);
  const plan: PaidPlanCode | 'free' = codes.includes('plus_family')
    ? 'plus_family'
    : codes.includes('family_premium')
      ? 'family_premium'
      : codes.includes('basic')
        ? 'basic'
        : 'free';

  await sql`
    update public.profiles
    set plan_code=${plan}, plan_type=${legacyPlanType(plan)}, updated_at=now()
    where id=${userId}::uuid
  `;
}

export async function POST(request: Request) {
  const secret = process.env.RECURRENTE_WEBHOOK_SECRET;
  if (!secret) return new NextResponse('Webhook not configured', { status: 503 });

  const rawBody = await request.text();
  const svixId = request.headers.get('svix-id');
  if (!verifySvix(
    rawBody,
    secret,
    svixId,
    request.headers.get('svix-timestamp'),
    request.headers.get('svix-signature'),
  )) return new NextResponse('Invalid signature', { status: 400 });

  let event: RecurrenteEvent;
  try { event = JSON.parse(rawBody) as RecurrenteEvent; }
  catch { return new NextResponse('Invalid JSON', { status: 400 }); }

  if (!event.id || !event.event_type || !svixId) return new NextResponse('Invalid event', { status: 400 });

  const sql = getAdminSql();
  const inserted = getRows<Record<string, unknown>>(await sql`
    insert into public.payment_events(provider,external_event_id,event_type,payload)
    values (
      'recurrente',${svixId},${event.event_type},
      ${JSON.stringify({
        type: event.type,
        status: event.status,
        checkout: event.checkout,
        subscription: event.subscription,
        created_at: event.created_at,
      })}::jsonb
    )
    on conflict(provider,external_event_id) do nothing
    returning id
  `);

  if (!inserted.length) {
    const [priorEvent] = getRows<Record<string, unknown>>(await sql`
      select processed_at from public.payment_events
      where provider='recurrente' and external_event_id=${svixId}
      limit 1
    `);
    if (!priorEvent) return new NextResponse('Could not inspect prior event', { status: 500 });
    if (priorEvent.processed_at) return NextResponse.json({ received: true, duplicate: true });
  }

  try {
    const checkoutId = event.checkout?.id;

    if (event.event_type === 'intent.succeeded' && event.status === 'succeeded' && checkoutId) {
      const [order] = getRows<Record<string, unknown>>(await sql`
        select id,user_id,product_code,status
        from public.payment_orders
        where provider='recurrente' and external_order_id=${checkoutId}
        limit 1
      `);
      if (order && order.status !== 'paid') {
        await sql`
          update public.payment_orders
          set status='paid',updated_at=now()
          where id=${order.id}::uuid and status='pending'
        `;
        const plan = normalizePaidPlan(String(order.product_code));
        if (plan) await refreshPlanFromPaidOrders(sql, String(order.user_id));
      }
    }

    if (event.event_type === 'subscription.create' && checkoutId && event.subscription?.id) {
      await sql`
        update public.payment_orders
        set external_subscription_id=${event.subscription.id},updated_at=now()
        where provider='recurrente' and external_order_id=${checkoutId}
      `;
    }

    if (event.event_type === 'subscription.past_due' && event.subscription?.id) {
      const [order] = getRows<Record<string, unknown>>(await sql`
        select id,metadata from public.payment_orders
        where provider='recurrente' and external_subscription_id=${event.subscription.id}
        limit 1
      `);
      if (order) {
        const metadata = order.metadata && typeof order.metadata === 'object' && !Array.isArray(order.metadata)
          ? order.metadata as Record<string, unknown> : {};
        await sql`
          update public.payment_orders
          set metadata=${JSON.stringify({
            ...metadata,
            subscription_state: 'past_due',
            past_due_at: new Date().toISOString(),
          })}::jsonb, updated_at=now()
          where id=${order.id}::uuid
        `;
        // Recurrente retries subscription charges daily up to 15 attempts.
        // Keep paid access during retries; subscription.cancel is the terminal event.
      }
    }

    if (['subscription.pause', 'subscription.cancel'].includes(event.event_type) && event.subscription?.id) {
      const [order] = getRows<Record<string, unknown>>(await sql`
        select id,user_id from public.payment_orders
        where provider='recurrente' and external_subscription_id=${event.subscription.id}
        limit 1
      `);
      if (order) {
        await sql`
          update public.payment_orders set status='canceled',updated_at=now()
          where id=${order.id}::uuid
        `;
        await refreshPlanFromPaidOrders(sql, String(order.user_id));
      }
    }

    if (['subscription.unpause', 'subscription.reactivate'].includes(event.event_type) && event.subscription?.id) {
      const [order] = getRows<Record<string, unknown>>(await sql`
        select id,user_id,product_code from public.payment_orders
        where provider='recurrente' and external_subscription_id=${event.subscription.id}
        limit 1
      `);
      if (order) {
        await sql`
          update public.payment_orders set status='paid',updated_at=now()
          where id=${order.id}::uuid
        `;
        const plan = normalizePaidPlan(String(order.product_code));
        if (plan) await refreshPlanFromPaidOrders(sql, String(order.user_id));
      }
    }

    if (event.event_type === 'refund.create' && checkoutId) {
      const [refundedOrder] = getRows<Record<string, unknown>>(await sql`
        update public.payment_orders
        set status='refunded',updated_at=now()
        where provider='recurrente' and external_order_id=${checkoutId}
        returning user_id
      `);
      if (refundedOrder?.user_id) {
        await refreshPlanFromPaidOrders(sql, String(refundedOrder.user_id));
      }
    }

    await sql`
      update public.payment_events
      set processed_at=now()
      where provider='recurrente' and external_event_id=${svixId}
    `;
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error('recurrente_event_processing_failed', error instanceof Error ? error.name : 'unknown');
    return new NextResponse('Event processing failed', { status: 500 });
  }
}
