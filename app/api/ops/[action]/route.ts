import { NextRequest, NextResponse } from 'next/server';
import { query } from '../../../../lib/database';
import { isLive, privateHeaders, RequestError, required } from '../../../../lib/http';
import { safeEqual } from '../../../../lib/live-auth';
import { liveProject, shortText, uuid } from '../../../../lib/live-projects';
import { queueRefund, resolveWithRelease, runWorker } from '../../../../lib/payment-worker';
import { matchesTransfer, orderWithTransfers, verifyOrder } from '../../../../lib/razorpay';

export const runtime = 'nodejs';
export const maxDuration = 120;

export async function POST(request: NextRequest, context: { params: Promise<{ action: string }> }) {
  if (!isLive()) return new Response(null, { status: 404 });
  const { action } = await context.params;
  const key = process.env[action === 'worker' ? 'KRIV_WORKER_SECRET' : 'KRIV_OPS_SECRET'] ?? '';
  if (key.length < 32 || !safeEqual(request.headers.get('authorization') ?? '', `Bearer ${key}`)) return new Response(null, { status: 401 });

  try {
    if (action === 'worker') return NextResponse.json(await runWorker(), { headers: privateHeaders });
    if (action === 'health') {
      const [jobs, outbox] = await Promise.all([
        query(`SELECT id,stage,settlement,hold_until,order_attempted_at FROM kriv_projects WHERE settlement='attention' OR stage='disputed'
          OR (stage IN ('funded','review','revision','disputed','releasing') AND hold_until < now()+interval '12 hours')
          OR (order_attempted_at < now()-interval '5 minutes' AND order_id IS NULL) ORDER BY created_at DESC LIMIT 100`),
        query(`SELECT project_id,operation,attempts,next_at FROM kriv_outbox WHERE done_at IS NULL AND attempts>0 ORDER BY next_at LIMIT 100`),
      ]);
      return NextResponse.json({ jobs: jobs.rows, outbox: outbox.rows }, { headers: privateHeaders });
    }
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') throw new RequestError('Invalid operation.');
    if (action === 'enable-editor') {
      if (typeof body.userId !== 'string' || !uuid.test(body.userId) || typeof body.linkedAccount !== 'string' ||
          !/^acc_[A-Za-z0-9]+$/.test(body.linkedAccount) || body.bankHoldVerified !== true) {
        throw new RequestError('Supply a profile ID and explicitly verify a hold-capable bank account in Razorpay.');
      }
      const result = await query('UPDATE kriv_editors SET enabled=true,linked_account=$2 WHERE user_id=$1', [body.userId, body.linkedAccount]);
      if (!result.rowCount) throw new RequestError('Editor profile not found.', 404);
    } else if (action === 'refund') {
      await queueRefund(String(body.projectId ?? ''), shortText(body.note, 1000, 'a resolution note'));
    } else if (action === 'resolve-release') {
      await resolveWithRelease(String(body.projectId ?? ''), shortText(body.note, 1000, 'a resolution note'));
    } else if (action === 'attach-order') {
      if (typeof body.orderId !== 'string' || !/^order_[A-Za-z0-9]+$/.test(body.orderId)) throw new RequestError('Enter a Razorpay order ID.');
      const project = await liveProject(String(body.projectId ?? ''));
      if (!project.order_attempted_at || project.order_id) throw new RequestError('No unresolved order creation for this project.', 409);
      const order = await orderWithTransfers(body.orderId);
      verifyOrder(project, order);
      if (!order.transfers?.items.some(transfer => matchesTransfer(project, transfer) && transfer.source === order.id && transfer.on_hold)) {
        throw new RequestError('The order has no matching held transfer.', 409);
      }
      await query("UPDATE kriv_projects SET order_id=$2 WHERE id=$1 AND order_id IS NULL AND stage='brief'", [project.id, order.id]);
    } else return new Response(null, { status: 404 });
    return NextResponse.json({ ok: true }, { headers: privateHeaders });
  } catch (error) {
    return NextResponse.json({ error: error instanceof RequestError ? error.message : 'Operation requires inspection.' },
      { status: error instanceof RequestError ? error.status : 503, headers: privateHeaders });
  }
}
