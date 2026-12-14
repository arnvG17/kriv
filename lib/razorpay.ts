import { createHmac } from 'node:crypto';
import { query, transaction } from './database';
import { RequestError, required } from './http';
import { safeEqual, type LiveUser } from './live-auth';
import { appendEvent, liveProject, participant, type LiveProject } from './live-projects';
import { configuration } from './config/environment';

type Collection<T> = { items: T[] };
type RazorOrder = { id: string; amount: number; currency: string; receipt: string; transfers?: Collection<RazorTransfer> };
type RazorPayment = { id: string; status: string; amount: number; order_id: string; currency: string; amount_refunded: number };
export type RazorTransfer = { id: string; recipient: string; source: string; amount: number; currency: string; on_hold: boolean;
  on_hold_until?: number | null; settlement_status: string; status: string; amount_reversed: number };
export type RazorRefund = { id: string; status: string; payment_id: string; amount: number };

export async function razor<T>(path: string, method = 'GET', body?: unknown, headers?: Record<string, string>) {
  if (method !== 'GET') throw new RequestError('Real-money payment operations are disabled. Use simulated escrow.', 403);
  const auth = Buffer.from(`${required('RAZORPAY_KEY_ID')}:${required('RAZORPAY_KEY_SECRET')}`).toString('base64');
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    method, headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(12_000), cache: 'no-store',
  });
  if (!response.ok) throw new Error(`Razorpay ${method} request returned ${response.status}.`);
  return await response.json() as T;
}

export function verifyWebhook(body: Buffer, signature: string) {
  return safeEqual(createHmac('sha256', required('RAZORPAY_WEBHOOK_SECRET')).update(body).digest('hex'), signature);
}

export const orderReceipt = (id: string) => `kriv-${id.replaceAll('-', '')}`;

export async function orderWithTransfers(id: string) {
  return razor<RazorOrder>(`/orders/${id}/?expand%5B%5D=transfers`);
}

export function matchesTransfer(project: LiveProject, transfer: RazorTransfer) {
  return transfer.recipient === project.linked_account && transfer.amount === project.seller_paise && transfer.currency === 'INR';
}

export function pendingHold(transfer: RazorTransfer) {
  return transfer.on_hold === true && transfer.settlement_status === 'on_hold' && transfer.status === 'processed' && transfer.amount_reversed === 0;
}

export async function checkoutOrder(id: string, user: LiveUser) {
  // Never create a paid order when required services have not been configured.
  if (!configuration().checkoutReady) throw new RequestError('Payments are not enabled. The project can be set up, but checkout is unavailable.', 503);
  const project = await transaction(async client => {
    const row = await liveProject(id, client, true);
    participant(row, user, 'buyer');
    if (row.stage !== 'brief' || row.payment_id) throw new RequestError('This project is not open for payment.', 409);
    if (row.order_id) return row;
    if (row.order_attempted_at) throw new RequestError('The payment order is being verified. Please contact support if it does not appear.', 409);
    const enabled = await query('SELECT 1 FROM kriv_editors WHERE user_id=$1 AND enabled AND linked_account=$2 FOR SHARE', [row.editor_id, row.linked_account], client);
    if (!enabled.rowCount) throw new RequestError('The editor’s payment account needs review.', 409);
    await query('UPDATE kriv_projects SET order_attempted_at=now() WHERE id=$1', [id], client);
    return row;
  });
  if (project.order_id) {
    await reconcileFunding(project);
    const refreshed = await liveProject(id);
    if (refreshed.payment_id) throw new RequestError('Payment received. Refresh the project for its latest status.', 409);
    return { orderId: project.order_id, key: required('RAZORPAY_KEY_ID'), amount: project.amount_paise };
  }

  // An uncertain POST stays reserved. Operations can attach the matching provider order by receipt.
  const order = await razor<RazorOrder>('/orders', 'POST', { amount: project.amount_paise, currency: 'INR', receipt: orderReceipt(id),
    transfers: [{ account: project.linked_account, amount: project.seller_paise, currency: 'INR', on_hold: true }] });
  verifyOrder(project, order);
  await query('UPDATE kriv_projects SET order_id=$2 WHERE id=$1 AND (order_id IS NULL OR order_id=$2)', [id, order.id]);
  return { orderId: order.id, key: required('RAZORPAY_KEY_ID'), amount: project.amount_paise };
}

export function verifyOrder(project: LiveProject, order: RazorOrder) {
  if (!/^order_[A-Za-z0-9]+$/.test(order.id) || order.amount !== project.amount_paise || order.currency !== 'INR' || order.receipt !== orderReceipt(project.id)) {
    throw new Error('Provider order does not match the project.');
  }
}

export async function reconcileFunding(project: LiveProject) {
  if (project.payment_mode === 'simulated') return;
  if (!project.order_id || project.stage !== 'brief') return;
  if (process.env.KRIV_HOLD_HOURS === undefined) throw new Error('Set KRIV_HOLD_HOURS to your provider-approved window.');
  const hours = Number(process.env.KRIV_HOLD_HOURS);
  if (!Number.isInteger(hours) || hours < 1 || hours > 720) throw new Error('Invalid KRIV_HOLD_HOURS.');
  const orderId = project.order_id;
  const { items: payments } = await razor<Collection<RazorPayment>>(`/orders/${orderId}/payments`);
  const payment = payments.find(item => item.status === 'captured' && item.order_id === orderId && item.amount === project.amount_paise && item.currency === 'INR' && item.amount_refunded === 0);
  if (!payment) return;
  const order = await orderWithTransfers(orderId);
  verifyOrder(project, order);
  const candidate = order.transfers?.items.find(item => matchesTransfer(project, item) && item.source === orderId);
  const transfer = candidate && /^trf_[A-Za-z0-9]+$/.test(candidate.id)
    ? await fetchTransfer({ ...project, transfer_id: candidate.id }) : undefined;
  const held = !!transfer && pendingHold(transfer);
  const localDeadline = Date.now() + hours * 3600_000;
  const deadline = new Date(transfer?.on_hold_until ? Math.min(localDeadline, transfer.on_hold_until * 1000) : localDeadline);
  const effective = held && deadline > new Date();
  await transaction(async client => {
    const row = await liveProject(project.id, client, true);
    if (row.stage !== 'brief' || row.order_id !== orderId) return;
    await query(`UPDATE kriv_projects SET payment_id=$2,transfer_id=$3,stage=$4,settlement=$5,hold_until=$6 WHERE id=$1`,
      [row.id, payment.id, transfer?.id ?? null, effective ? 'funded' : 'brief', effective ? 'held' : 'attention', effective ? deadline : null], client);
    if (effective) await appendEvent(row.id, 'fund', null, client);
  });
}

export async function fetchTransfer(project: LiveProject) {
  if (project.payment_mode === 'simulated') throw new Error('Simulated projects have no provider transfer.');
  if (!project.transfer_id) throw new Error('Transfer has not been verified.');
  const transfer = await razor<RazorTransfer>(`/transfers/${project.transfer_id}`);
  if (transfer.id !== project.transfer_id || !matchesTransfer(project, transfer)) throw new Error('Provider transfer changed.');
  return transfer;
}
