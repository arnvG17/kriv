import { query, transaction } from './database';
import { RequestError } from './http';
import type { LiveUser } from './live-auth';
import { appendEvent, liveProject, participant, type LiveProject } from './live-projects';
import { preflightFinal, preflightSource } from './live-media';

/** Application simulation of Route's collection / held settlement / release sequence. */
export function requireSimulated(project: LiveProject) {
  if (project.payment_mode !== 'simulated') throw new RequestError('This project is not using simulated escrow.', 409);
  if (project.order_id || project.payment_id || project.transfer_id || project.refund_id) {
    throw new RequestError('Provider-backed payment records cannot enter simulated escrow.', 409);
  }
}

export async function fundSimulatedProject(id: string, user: LiveUser) {
  await transaction(async client => {
    const project = await liveProject(id, client, true);
    participant(project, user, 'buyer');
    requireSimulated(project);
    if (project.simulated_funded_at) return;
    if (project.stage !== 'brief') throw new RequestError('The editor must accept the brief before checkout.', 409);
    await preflightSource(project, client);
    await query(`UPDATE kriv_projects SET stage='funded',settlement='held',simulated_funded_at=now() WHERE id=$1`, [id], client);
    await appendEvent(id, 'fund', 'Simulated client payment received. Settlement held; no real money moved.', client);
  });
}

export async function approveSimulatedProject(id: string, user: LiveUser, version: unknown) {
  await transaction(async client => {
    const project = await liveProject(id, client, true);
    participant(project, user, 'buyer');
    requireSimulated(project);
    if (!Number.isInteger(version) || version !== project.version) throw new RequestError('Choose the latest submitted version before approving.', 409);
    if (project.stage === 'released' && project.approved_version === version && project.simulated_released_at) return;
    if (project.stage !== 'review' || !project.simulated_funded_at || project.settlement !== 'held') {
      throw new RequestError('Approval requires a submitted final and a held test payment.', 409);
    }
    // Verify the actual finalized object before changing payment or delivery state.
    const finalId = await preflightFinal(project, client);
    await query(`UPDATE kriv_projects SET stage='released',settlement='settled',approved_version=$2,
      approved_final_id=$3,simulated_released_at=now() WHERE id=$1`, [id, version, finalId], client);
    await appendEvent(id, 'approve', `Client approved version ${version}. Final verified in storage; simulated editor payout released. No real money moved.`, client);
    // Deliberately no provider call and no live payment outbox command.
  });
}
