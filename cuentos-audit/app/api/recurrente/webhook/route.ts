import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';
import postgres from 'postgres';
import { getAdminSql, getRows } from '@/lib/db/admin';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type SqlExecutor = ReturnType<typeof postgres> | postgres.TransactionSql;
type JsonRecord = Record<string, unknown>;

type RecurrenteEvent = {
  id?: string;
  event_type?: string;
  type?: string;
  status?: string;
  created_at?: string;
  intent_id?: string;
  amount_in_cents?: number;
  currency?: string;
  billing_reason?: string;
  billing_period?: { start?: string | null; end?: string | null } | null;
  checkout?: { id?: string | null; status?: string; metadata?: string | JsonRecord | null } | null;
  subscription?: { id?: string | null; status?: string } | null;
  product?: { id?: string | null } | null;
  metadata?: JsonRecord | null;
  cancel_at?: string | null;
  cancel_at_period_end?: boolean;
  cancelled_at?: string | null;
  ended_at?: string | null;
};

type PaymentOrder = {
  id: string;
  user_id: string;
  product_code: string;
  amount: number | string;
  currency: string;
  status: string;
  metadata: JsonRecord | null;
  external_order_id: string | null;
  external_subscription_id: string | null;
};

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : {};
}

function rows<T extends Record<string, unknown>>(value: unknown): T[] {
  return getRows<T>(value);
}

function execute(sql: SqlExecutor, query: string, values: unknown[] = []) {
  return sql.unsafe(query, values as postgres.ParameterOrJSON<never>[]);
}

function verifySvix(rawBody: string, secret: string, id: string | null, timestamp: string | null, signatures: string | null) {
  if (!id || !timestamp || !signatures || !secret.startsWith('whsec_')) return false;
  const sentAt = Number(timestamp);
  if (!Number.isFinite(sentAt) || Math.abs(Date.now() / 1000 - sentAt) > 300) return false;

  const key = Buffer.from(secret.slice('whsec_'.length), 'base64');
  if (!key.length) return false;

  const expected = createHmac('sha256', key).update(id + '.' + timestamp + '.' + rawBody).digest('base64');
  return signatures.split(' ').some((entry) => {
    const [version, value] = entry.split(',');
    if (version !== 'v1' || !value) return false;
    const received = Buffer.from(value);
    const calculated = Buffer.from(expected);
    return received.length === calculated.length && timingSafeEqual(received, calculated);
  });
}

function getLocalOrderId(event: RecurrenteEvent) {
  const checkoutMetadata = event.checkout?.metadata;
  const value = typeof checkoutMetadata === 'string'
    ? checkoutMetadata
    : checkoutMetadata?.app_order_id ?? event.metadata?.app_order_id;
  return typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value) ? value : null;
}

async function findOrder(sql: SqlExecutor, event: RecurrenteEvent): Promise<PaymentOrder | null> {
  const baseColumns = 'id,user_id,product_code,amount,currency,status,metadata,external_order_id,external_subscription_id';
  const localOrderId = getLocalOrderId(event);

  if (localOrderId) {
    const found = rows<PaymentOrder>(await execute(
      sql,
      'select ' + baseColumns + ' from public.payment_orders where provider=$1 and id=$2::uuid limit 1 for update',
      ['recurrente', localOrderId],
    ));
    if (found[0]) return found[0];
  }

  if (event.checkout?.id) {
    const found = rows<PaymentOrder>(await execute(
      sql,
      'select ' + baseColumns + ' from public.payment_orders where provider=$1 and external_order_id=$2 limit 1 for update',
      ['recurrente', event.checkout.id],
    ));
    if (found[0]) return found[0];
  }

  const subscriptionId = event.subscription?.id
    ?? (event.event_type?.startsWith('subscription.') ? event.id : null);

  if (subscriptionId) {
    const found = rows<PaymentOrder>(await execute(
      sql,
      'select ' + baseColumns + ' from public.payment_orders where provider=$1 and external_subscription_id=$2 limit 1 for update',
      ['recurrente', subscriptionId],
    ));
    if (found[0]) return found[0];
  }

  return null;
}

async function refreshEntitlement(sql: SqlExecutor, userId: string) {
  await execute(sql, 'select public.refresh_profile_entitlement($1::uuid)', [userId]);
}

async function flagBillingReview(sql: SqlExecutor, order: PaymentOrder, reason: string, eventId: string) {
  const metadata = {
    ...asRecord(order.metadata),
    billing_review_required: true,
    billing_review_reason: reason,
    billing_review_event_id: eventId,
  };
  await execute(
    sql,
    'update public.payment_orders set metadata=$2::jsonb,updated_at=now() where id=$1::uuid',
    [order.id, JSON.stringify(metadata)],
  );
}

async function recordSuccessfulIntent(sql: SqlExecutor, event: RecurrenteEvent) {
  if (!event.id || typeof event.amount_in_cents !== 'number' || !Number.isFinite(event.amount_in_cents) || event.amount_in_cents < 0) {
    return;
  }

  const order = await findOrder(sql, event);
  if (!order) return;

  const metadata = asRecord(order.metadata);
  const expectedProductId = typeof metadata.product_id === 'string' ? metadata.product_id : null;
  const actualProductId = typeof event.product?.id === 'string' ? event.product.id : null;

  if (expectedProductId && actualProductId && expectedProductId !== actualProductId) {
    await flagBillingReview(sql, order, 'product_id_mismatch', event.id);
    return;
  }

  const amount = Number((event.amount_in_cents / 100).toFixed(2));
  const pendingAmount = metadata.amount_pending === true || Number(order.amount) === 0;
  if (!pendingAmount && Math.round(Number(order.amount) * 100) !== event.amount_in_cents) {
    await flagBillingReview(sql, order, 'amount_mismatch', event.id);
    return;
  }
  if (event.currency && event.currency !== order.currency) {
    await flagBillingReview(sql, order, 'currency_mismatch', event.id);
    return;
  }

  const subscriptionId = event.subscription?.id ?? order.external_subscription_id;
  const period = event.billing_period ?? null;
  const nextMetadata = {
    ...metadata,
    amount_pending: false,
    billing_review_required: false,
    last_intent_id: event.id,
    billing_reason: event.billing_reason ?? null,
    billing_period: period,
    subscription_state: subscriptionId ? 'active' : metadata.subscription_state,
  };

  await execute(sql,
    'update public.payment_orders set status=$2,external_order_id=coalesce(external_order_id,$3),external_subscription_id=coalesce($4,external_subscription_id),amount=$5,currency=$6,metadata=$7::jsonb,updated_at=now() where id=$1::uuid',
    [order.id, 'paid', event.checkout?.id ?? null, subscriptionId ?? null, amount, event.currency ?? order.currency, JSON.stringify(nextMetadata)],
  );

  await execute(sql,
    'insert into public.payment_intents(id,order_id,user_id,provider,external_subscription_id,status,amount,currency,billing_reason,billing_period_start,billing_period_end,metadata) values($1,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,$10::timestamptz,$11::timestamptz,$12::jsonb) on conflict(id) do update set order_id=excluded.order_id,user_id=excluded.user_id,external_subscription_id=excluded.external_subscription_id,status=excluded.status,amount=excluded.amount,currency=excluded.currency,billing_reason=excluded.billing_reason,billing_period_start=excluded.billing_period_start,billing_period_end=excluded.billing_period_end,metadata=excluded.metadata,updated_at=now()',
    [
      event.id,
      order.id,
      order.user_id,
      'recurrente',
      subscriptionId ?? null,
      'paid',
      amount,
      event.currency ?? order.currency,
      event.billing_reason ?? null,
      period?.start ?? null,
      period?.end ?? null,
      JSON.stringify({ checkout_id: event.checkout?.id ?? null, product_id: actualProductId }),
    ],
  );

  await refreshEntitlement(sql, order.user_id);
}

async function recordFailedIntent(sql: SqlExecutor, event: RecurrenteEvent) {
  if (!event.id) return;
  const order = await findOrder(sql, event);
  if (!order) return;

  const amount = typeof event.amount_in_cents === 'number'
    ? Number((event.amount_in_cents / 100).toFixed(2))
    : Number(order.amount);

  await execute(sql,
    'insert into public.payment_intents(id,order_id,user_id,provider,external_subscription_id,status,amount,currency,billing_reason,billing_period_start,billing_period_end,metadata) values($1,$2::uuid,$3::uuid,$4,$5,$6,$7,$8,$9,$10::timestamptz,$11::timestamptz,$12::jsonb) on conflict(id) do update set status=excluded.status,updated_at=now()',
    [
      event.id,
      order.id,
      order.user_id,
      'recurrente',
      event.subscription?.id ?? order.external_subscription_id,
      'failed',
      amount,
      event.currency ?? order.currency,
      event.billing_reason ?? null,
      event.billing_period?.start ?? null,
      event.billing_period?.end ?? null,
      JSON.stringify({ checkout_id: event.checkout?.id ?? null }),
    ],
  );

  if (order.status === 'pending' && event.checkout?.id) {
    await execute(sql,
      'update public.payment_orders set status=$2,updated_at=now() where id=$1::uuid and status=$3',
      [order.id, 'failed', 'pending'],
    );
  } else if (event.subscription?.id) {
    const metadata = { ...asRecord(order.metadata), subscription_state: 'past_due', past_due_at: new Date().toISOString() };
    await execute(sql,
      'update public.payment_orders set metadata=$2::jsonb,updated_at=now() where id=$1::uuid',
      [order.id, JSON.stringify(metadata)],
    );
  }
}

async function processSubscriptionEvent(sql: SqlExecutor, event: RecurrenteEvent) {
  const subscriptionId = event.id;
  if (!subscriptionId) return;

  const order = await findOrder(sql, event);
  // Recurrente may deliver subscription.create before intent.succeeded. Returning 5xx
  // rolls back this receipt so Svix retries after the intent has linked checkout -> order.
  if (!order) throw new Error('RECURRENTE_SUBSCRIPTION_ORDER_NOT_LINKED');

  const metadata = asRecord(order.metadata);
  const now = new Date().toISOString();

  switch (event.event_type) {
    case 'subscription.create': {
      const next = { ...metadata, subscription_state: 'active', subscription_created_at: now };
      await execute(sql,
        'update public.payment_orders set external_subscription_id=$2,metadata=$3::jsonb,updated_at=now() where id=$1::uuid',
        [order.id, subscriptionId, JSON.stringify(next)],
      );
      break;
    }
    case 'subscription.past_due': {
      const next = { ...metadata, subscription_state: 'past_due', past_due_at: now };
      await execute(sql,
        'update public.payment_orders set metadata=$2::jsonb,updated_at=now() where id=$1::uuid',
        [order.id, JSON.stringify(next)],
      );
      break;
    }
    case 'subscription.pause': {
      const next = { ...metadata, subscription_state: 'paused', paused_at: now };
      await execute(sql,
        'update public.payment_orders set metadata=$2::jsonb,updated_at=now() where id=$1::uuid',
        [order.id, JSON.stringify(next)],
      );
      break;
    }
    case 'subscription.unpause':
    case 'subscription.reactivate': {
      const next = { ...metadata, subscription_state: 'active', reactivated_at: now };
      await execute(sql,
        'update public.payment_orders set metadata=$2::jsonb,updated_at=now() where id=$1::uuid',
        [order.id, JSON.stringify(next)],
      );
      await refreshEntitlement(sql, order.user_id);
      break;
    }
    case 'subscription.update': {
      const next = {
        ...metadata,
        subscription_state: event.status ?? metadata.subscription_state ?? 'unknown',
        subscription_status_updated_at: now,
      };
      await execute(sql,
        'update public.payment_orders set metadata=$2::jsonb,updated_at=now() where id=$1::uuid',
        [order.id, JSON.stringify(next)],
      );
      break;
    }
    case 'subscription.cancel': {
      const periodEndCancellation = event.cancel_at_period_end === true
        || (typeof event.cancel_at === 'string' && new Date(event.cancel_at).getTime() > Date.now());
      const endedImmediately = typeof event.ended_at === 'string'
        && new Date(event.ended_at).getTime() <= Date.now();
      const next = {
        ...metadata,
        subscription_state: 'canceled',
        canceled_at: event.cancelled_at ?? now,
        cancel_at: event.cancel_at ?? null,
        cancel_at_period_end: periodEndCancellation,
        ended_at: event.ended_at ?? null,
      };
      await execute(sql,
        'update public.payment_orders set status=$2,metadata=$3::jsonb,updated_at=now() where id=$1::uuid',
        [order.id, 'canceled', JSON.stringify(next)],
      );
      // Cancellation at period end must not revoke already-paid access early.
      if (endedImmediately && !periodEndCancellation) {
        await execute(sql,
          'update public.payment_intents set status=$2,updated_at=now() where external_subscription_id=$1 and billing_period_end is not null and billing_period_end > now()',
          [subscriptionId, 'canceled'],
        );
      }
      await refreshEntitlement(sql, order.user_id);
      break;
    }
    default:
      break;
  }
}

async function processRefundEvent(sql: SqlExecutor, event: RecurrenteEvent) {
  if (!event.intent_id || typeof event.amount_in_cents !== 'number') return;

  const [intent] = rows<{ id: string; amount: number | string; user_id: string; metadata: JsonRecord | null }>(
    await execute(sql,
      'select id,amount,user_id,metadata from public.payment_intents where id=$1 and provider=$2 limit 1 for update',
      [event.intent_id, 'recurrente'],
    ),
  );
  if (!intent) return;

  const refundAmount = Number((event.amount_in_cents / 100).toFixed(2));
  if (refundAmount >= Number(intent.amount)) {
    await execute(sql,
      'update public.payment_intents set status=$2,updated_at=now() where id=$1',
      [event.intent_id, 'refunded'],
    );
  } else {
    const next = {
      ...asRecord(intent.metadata),
      partial_refund_amount: refundAmount,
      partial_refund_at: new Date().toISOString(),
    };
    await execute(sql,
      'update public.payment_intents set metadata=$2::jsonb,updated_at=now() where id=$1',
      [event.intent_id, JSON.stringify(next)],
    );
  }

  await refreshEntitlement(sql, intent.user_id);
}

async function processEvent(sql: SqlExecutor, event: RecurrenteEvent) {
  if (event.event_type === 'intent.succeeded' && event.status === 'succeeded') {
    await recordSuccessfulIntent(sql, event);
    return;
  }
  if (event.event_type === 'intent.failed') {
    await recordFailedIntent(sql, event);
    return;
  }
  if (event.event_type?.startsWith('subscription.')) {
    await processSubscriptionEvent(sql, event);
    return;
  }
  if (event.event_type === 'refund.create') {
    await processRefundEvent(sql, event);
  }
}

export async function POST(request: Request) {
  const secret = process.env.RECURRENTE_WEBHOOK_SECRET;
  if (!secret) return new NextResponse('Webhook not configured', { status: 503 });

  const rawBody = await request.text();
  if (rawBody.length > 1024 * 1024) return new NextResponse('Payload too large', { status: 413 });

  const svixId = request.headers.get('svix-id');
  if (!verifySvix(rawBody, secret, svixId, request.headers.get('svix-timestamp'), request.headers.get('svix-signature'))) {
    return new NextResponse('Invalid signature', { status: 400 });
  }

  let event: RecurrenteEvent;
  try {
    event = JSON.parse(rawBody) as RecurrenteEvent;
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 });
  }
  if (!event.id || !event.event_type || !svixId) return new NextResponse('Invalid event', { status: 400 });

  try {
    const sql = getAdminSql();
    const outcome = await sql.begin(async (tx) => {
      const inserted = rows<{ id: string }>(await execute(tx,
        'insert into public.payment_events(provider,external_event_id,event_type,payload) values($1,$2,$3,$4::jsonb) on conflict(provider,external_event_id) do nothing returning id',
        ['recurrente', svixId, event.event_type, JSON.stringify({
          event_id: event.id,
          event_type: event.event_type,
          status: event.status,
          checkout_id: event.checkout?.id ?? null,
          subscription_id: event.subscription?.id ?? (event.event_type?.startsWith('subscription.') ? event.id : null),
          intent_id: event.intent_id ?? null,
          billing_reason: event.billing_reason ?? null,
          billing_period: event.billing_period ?? null,
          product_id: event.product?.id ?? null,
          cancel_at: event.cancel_at ?? null,
          cancel_at_period_end: event.cancel_at_period_end ?? false,
          cancelled_at: event.cancelled_at ?? null,
          ended_at: event.ended_at ?? null,
          created_at: event.created_at ?? null,
        })],
      ));

      if (!inserted.length) {
        const [previous] = rows<{ processed_at: string | null }>(await execute(tx,
          'select processed_at from public.payment_events where provider=$1 and external_event_id=$2 for update',
          ['recurrente', svixId],
        ));
        if (!previous) throw new Error('WEBHOOK_EVENT_LOCK_MISSING');
        if (previous.processed_at) return { duplicate: true };
      }

      await processEvent(tx, event);
      await execute(tx,
        'update public.payment_events set processed_at=now() where provider=$1 and external_event_id=$2',
        ['recurrente', svixId],
      );
      return { duplicate: false };
    });

    return NextResponse.json({ received: true, duplicate: outcome.duplicate });
  } catch (error) {
    console.error('recurrente_event_processing_failed', error instanceof Error ? error.name : 'unknown');
    return new NextResponse('Event processing failed', { status: 500 });
  }
}
