import { randomUUID } from 'node:crypto';
import { query, transaction } from './database';
import { RequestError } from './http';
import { preflightFinal } from './live-media';
import { appendEvent, liveProject, uuid, type LiveProject } from './live-projects';
import { fetchTransfer, pendingHold, razor, reconcileFunding, type RazorRefund } from './razorpay';

type Command = { project_id: string; operation: 'release' | 'refund'; attempts: number; lease_token: string; issued_at: Date | null };

async function lease() {
  const token = randomUUID();
  return (await query<Command>(`WITH due AS (SELECT project_id,operation FROM kriv_outbox WHERE done_at IS NULL AND next_at<=now()
    AND (lease_until IS NULL OR lease_until<now()) ORDER BY next_at LIMIT 1 FOR UPDATE SKIP LOCKED)
    UPDATE kriv_outbox o SET attempts=o.attempts+1,lease_token=$1,lease_until=now()+interval '5 minutes'
    FROM due WHERE o.project_id=due.project_id AND o.operation=due.operation RETURNING o.*`, [token])).rows[0];
}

async function release(project: LiveProject, command: Command) {
  if (project.stage === 'released') return;
  if (project.stage !== 'releasing') throw new Error('Project does not have a release decision.');
  await preflightFinal(project);
  const current = await fetchTransfer(project);
  if (current.amount_reversed !== 0) throw new Error('Transfer has been reversed.');
  if (pendingHold(current)) {
    if (!project.hold_until || project.hold_until <= new Date()) throw new Error('The release window expired.');
    await transaction(async client => {
      const latest = await liveProject(project.id, client, true);
      if (latest.stage !== 'releasing' || latest.settlement !== 'releasing') throw new Error('Payment review interrupted release.');
      await query(`UPDATE kriv_outbox SET issued_at=COALESCE(issued_at,now()) WHERE project_id=$1 AND operation='release' AND lease_token=$2`, [project.id, command.lease_token], client);
    });
    await razor(`/transfers/${current.id}`, 'PATCH', { on_hold: false });
  } else if (!command.issued_at) {
    throw new Error('The provider removed the hold before Kriv initiated release.');
  }
  const verified = await fetchTransfer(project);
  if (verified.on_hold || verified.status !== 'processed' || !['pending', 'settled'].includes(verified.settlement_status) || verified.amount_reversed !== 0) {
    throw new Error('Settlement release not yet confirmed.');
  }
  const updated = await query(`UPDATE kriv_projects SET stage='released',settlement=$2 WHERE id=$1 AND stage='releasing' AND settlement='releasing'`, [project.id, verified.settlement_status]);
  if (!updated.rowCount) throw new Error('Payment review interrupted release.');
}

async function refund(project: LiveProject) {
  if (project.stage === 'refunded') return;
  if (!project.payment_id || project.stage !== 'refunding') throw new Error('Project does not have a refund decision.');
  const paymentId = project.payment_id;
  const receipt = `rf-${project.id.replaceAll('-', '')}`;
  const path = `/payments/${paymentId}/refund`;
  const providerRefund = project.refund_id
    ? await razor<RazorRefund>(`/refunds/${project.refund_id}`)
    : await razor<RazorRefund>(path, 'POST', { amount: project.amount_paise, receipt, reverse_all: 1 }, { 'X-Refund-Idempotency': receipt });
  if (providerRefund.payment_id !== paymentId || providerRefund.amount !== project.amount_paise || !/^rfnd_[A-Za-z0-9]+$/.test(providerRefund.id)) {
    throw new Error('Refund does not match the project.');
  }
  await query('UPDATE kriv_projects SET refund_id=$2 WHERE id=$1 AND refund_id IS NULL', [project.id, providerRefund.id]);
  if (providerRefund.status !== 'processed') throw new Error('Refund has not processed.');
  const reversed = await fetchTransfer(project);
  if (reversed.amount_reversed !== project.seller_paise) throw new Error('Seller transfer reversal not confirmed.');
  await transaction(async client => {
    const row = await liveProject(project.id, client, true);
    if (row.stage !== 'refunding') return;
    await query("UPDATE kriv_projects SET stage='refunded',settlement='refunded' WHERE id=$1", [project.id], client);
    await appendEvent(project.id, 'refund', null, client);
  });
}

async function processCommand(command: Command) {
  try {
    const project = await liveProject(command.project_id);
    if (project.payment_mode === 'simulated') throw new Error('Simulated escrow cannot enter the provider worker.');
    await (command.operation === 'release' ? release(project, command) : refund(project));
    await query('UPDATE kriv_outbox SET done_at=now(),lease_until=NULL,last_error=NULL WHERE project_id=$1 AND operation=$2 AND lease_token=$3',
      [command.project_id, command.operation, command.lease_token]);
    return true;
  } catch (error) {
    const delay = Math.min(60, 2 ** Math.min(command.attempts, 6));
    const message = error instanceof Error ? error.message.split('\n')[0].slice(0, 200) : 'Provider operation failed.';
    await query(`UPDATE kriv_outbox SET lease_until=NULL,next_at=now()+($4::int*interval '1 minute'),last_error=$5
      WHERE project_id=$1 AND operation=$2 AND lease_token=$3`, [command.project_id, command.operation, command.lease_token, delay, message]);
    return false;
  }
}

export async function reconcileProject(project: LiveProject) {
  if (project.payment_mode === 'simulated') return;
  if (project.stage === 'brief') return reconcileFunding(project);
  if (!project.transfer_id) return;
  const transfer = await fetchTransfer(project);
  if (project.stage === 'released') {
    const state = transfer.amount_reversed > 0 ? 'attention' : transfer.settlement_status === 'settled' ? 'settled' : null;
    if (state) await query("UPDATE kriv_projects SET settlement=$2 WHERE id=$1 AND stage='released' AND settlement IN ('pending','settled')", [project.id, state]);
  } else if (['funded', 'review', 'revision', 'disputed'].includes(project.stage) && (!pendingHold(transfer) || (project.hold_until && project.hold_until <= new Date()))) {
    await query(`UPDATE kriv_projects SET settlement='attention' WHERE id=$1 AND stage IN ('funded','review','revision','disputed')`, [project.id]);
  }
}

export async function runWorker() {
  let done = 0;
  let retrying = 0;
  for (let index = 0; index < 3; index += 1) {
    const command = await lease();
    if (!command) break;
    if (await processCommand(command)) done += 1;
    else retrying += 1;
  }
  const { rows } = await query<LiveProject>(`WITH pending AS (
    SELECT id FROM kriv_projects WHERE payment_mode='live' AND order_id IS NOT NULL AND (
      stage='brief' OR (stage='released' AND settlement IN ('pending','settled')) OR stage IN ('funded','review','revision','disputed'))
      AND (reconciled_at IS NULL OR reconciled_at<now()-interval '3 minutes')
    ORDER BY reconciled_at NULLS FIRST LIMIT 6 FOR UPDATE SKIP LOCKED)
    UPDATE kriv_projects p SET reconciled_at=now() FROM pending WHERE p.id=pending.id RETURNING p.*`);
  const checked = await Promise.allSettled(rows.map(reconcileProject));
  return { done, retrying, checked: checked.length, reconciliationErrors: checked.filter(result => result.status === 'rejected').length };
}

export async function queueRefund(id: string, note: string) {
  if (!uuid.test(id) || !note || note.length > 1000) throw new RequestError('A project and a resolution note are required.');
  await transaction(async client => {
    const project = await liveProject(id, client, true);
    if (project.payment_mode === 'simulated') throw new RequestError('Simulated projects cannot use provider refunds.', 409);
    if (project.stage !== 'disputed' || !project.payment_id || !project.transfer_id) throw new RequestError('Only a funded dispute can be refunded here.', 409);
    await query("UPDATE kriv_projects SET stage='refunding',settlement='refunding' WHERE id=$1", [id], client);
    await query(`INSERT INTO kriv_outbox(project_id,operation) VALUES ($1,'refund')`, [id], client);
    await appendEvent(id, 'refund_requested', note, client);
  });
}

export async function resolveWithRelease(id: string, note: string) {
  const candidate = await liveProject(id);
  if (candidate.payment_mode === 'simulated') throw new RequestError('Simulated projects require client approval, not a provider release.', 409);
  if (candidate.stage !== 'disputed' || candidate.version < 1 || !candidate.hold_until || candidate.hold_until <= new Date()) {
    throw new RequestError('Release requires a disputed job with a locked submission and a current hold.', 409);
  }
  await preflightFinal(candidate);
  if (!pendingHold(await fetchTransfer(candidate))) throw new RequestError('The provider hold needs review.', 409);
  await transaction(async client => {
    const project = await liveProject(id, client, true);
    if (project.stage !== 'disputed' || project.version !== candidate.version || project.settlement !== 'held') {
      throw new RequestError('The dispute has changed or the payment needs review.', 409);
    }
    await query("UPDATE kriv_projects SET stage='releasing',settlement='releasing' WHERE id=$1", [id], client);
    await query("INSERT INTO kriv_outbox(project_id,operation) VALUES ($1,'release')", [id], client);
    await appendEvent(id, 'resolution', note, client);
  });
}
