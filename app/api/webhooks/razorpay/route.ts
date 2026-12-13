import { NextRequest, NextResponse } from 'next/server';
import { query, transaction } from '../../../../lib/database';
import { isLive } from '../../../../lib/http';
import { verifyWebhook } from '../../../../lib/razorpay';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  if (!isLive() || !process.env.RAZORPAY_WEBHOOK_SECRET?.trim()) return new Response(null, { status: 503 });
  const signature = request.headers.get('x-razorpay-signature') ?? '';
  const eventId = request.headers.get('x-razorpay-event-id') ?? '';
  if (!/^[a-f0-9]{64}$/i.test(signature) || !/^[A-Za-z0-9_-]{1,120}$/.test(eventId)) return new Response(null, { status: 401 });
  const raw = Buffer.from(await request.arrayBuffer());
  if (raw.length > 128_000 || !verifyWebhook(raw, signature)) return new Response(null, { status: 401 });
  let event;
  try { event = JSON.parse(raw.toString('utf8')); }
  catch { return new Response(null, { status: 400 }); }
  if (!event || typeof event !== 'object') return new Response(null, { status: 400 });
  const kind = event.event;
  const order = event.payload?.payment?.entity?.order_id ?? event.payload?.order?.entity?.id;
  const payment = event.payload?.dispute?.entity?.payment_id ?? event.payload?.refund?.entity?.payment_id;
  const transfer = event.payload?.transfer?.entity?.id;
  const resource = [order, payment, transfer].find(value => typeof value === 'string');
  if (typeof kind !== 'string' || kind.length > 70 || !resource) return NextResponse.json({ received: true });
  await transaction(async client => {
    const inserted = await query('INSERT INTO kriv_webhooks(id,resource_id,kind) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [eventId, resource, kind], client);
    if (!inserted.rowCount) return;
    if (kind.startsWith('payment.dispute.') || kind === 'refund.processed') {
      await query(`UPDATE kriv_projects SET settlement='attention',reconciled_at=NULL
        WHERE payment_id=$1 AND stage NOT IN ('refunding','refunded')`, [payment ?? null], client);
    }
    await query('UPDATE kriv_projects SET reconciled_at=NULL WHERE order_id=$1 OR transfer_id=$2 OR payment_id=$3', [order ?? null, transfer ?? null, payment ?? null], client);
  });
  return NextResponse.json({ received: true });
}
