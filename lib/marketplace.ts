import { query, transaction, type DatabaseClient } from './database';
import { RequestError } from './http';
import type { LiveUser } from './live-auth';
import { appendEvent, liveProject, participant, shortText, threadMessagesSql, uuid } from './live-projects';
import type { Job, ProjectAlert } from './projects';

// Fixture accounts can only discover and contact their own test pair.
const sameWorkspace = `CASE WHEN b.google_sub LIKE 'dummy:%' OR e.google_sub LIKE 'dummy:%'
  THEN b.google_sub LIKE 'dummy:%' AND e.google_sub LIKE 'dummy:%'
    AND split_part(b.google_sub,':',2)=split_part(e.google_sub,':',2)
  ELSE true END`;

export async function listJobs(user: LiveUser) {
  const { rows } = await query<Job>(`SELECT p.id,p.title,p.brief,p.amount_paise AS "amountPaise",b.name AS "buyerName",
    CASE WHEN thread.editor_id IS NOT NULL THEN json_build_object(
      'editorId',thread.editor_id,'editorName',e.name,'direction',thread.direction,'messages',${threadMessagesSql}
    ) END AS offer
    FROM kriv_projects p JOIN kriv_users b ON b.id=p.buyer_id
    JOIN kriv_editors active ON active.user_id=$1 AND active.enabled JOIN kriv_users e ON e.id=active.user_id
    LEFT JOIN kriv_project_offers thread ON thread.project_id=p.id AND thread.editor_id=e.id
    WHERE p.stage='opening' AND p.published_at IS NOT NULL AND p.buyer_id<>e.id AND ${sameWorkspace}
    ORDER BY (thread.direction='invite') DESC NULLS LAST,p.published_at DESC LIMIT 100`, [user.id]);
  return rows;
}

export async function projectAlerts(user: LiveUser) {
  const { rows } = await query<ProjectAlert>(`SELECT a.id::text AS id,p.id AS "projectId",a.message,p.title,
    (p.stage='opening' AND p.buyer_id<>$1) AS job
    FROM kriv_project_alerts a JOIN kriv_projects p ON p.id=a.project_id
    WHERE a.user_id=$1 AND a.read_at IS NULL AND (p.stage='opening' OR p.buyer_id=$1 OR p.editor_id=$1)
    ORDER BY a.id DESC LIMIT 30`, [user.id]);
  return rows;
}

export async function readProjectAlert(user: LiveUser, id: unknown) {
  if (typeof id !== 'string' || !/^\d{1,18}$/.test(id)) throw new RequestError('Alert not found.', 404);
  await query('UPDATE kriv_project_alerts SET read_at=now() WHERE id=$1 AND user_id=$2 AND read_at IS NULL', [id, user.id]);
}

async function alertProject(userId: string, projectId: string, message: string, client: DatabaseClient) {
  await query('INSERT INTO kriv_project_alerts(user_id,project_id,message) VALUES($1,$2,$3)', [userId, projectId, message], client);
}

export async function publishJob(id: string, user: LiveUser) {
  await transaction(async client => {
    const project = await liveProject(id, client, true);
    participant(project, user, 'buyer');
    if (project.stage !== 'opening') throw new RequestError('This project already has an editor.', 409);
    if (project.published_at) return;
    if (!project.source_upload_id) throw new RequestError('Add source footage before publishing the job.', 409);
    await query('UPDATE kriv_projects SET published_at=now() WHERE id=$1', [id], client);
    await appendEvent(id, 'publish', null, client);
  });
}

export async function expressInterest(id: string, user: LiveUser, editor: unknown, value: unknown) {
  const note = typeof value === 'string' && !value.trim() ? null : value == null ? null : shortText(value, 1000, 'a message');
  return transaction(async client => {
    const project = await liveProject(id, client, true);
    const buyer = project.buyer_id;
    const isBuyer = user.id === buyer;
    const editorId = isBuyer ? editor : user.id;
    if (typeof editorId !== 'string' || !uuid.test(editorId) || editorId === buyer) throw new RequestError('Choose an available editor.');
    const eligible = await query(`SELECT 1 FROM kriv_users b JOIN kriv_editors active ON active.user_id=$2 AND active.enabled
      JOIN kriv_users e ON e.id=active.user_id WHERE b.id=$1 AND ${sameWorkspace}`, [buyer, editorId], client);
    if (!eligible.rowCount) throw new RequestError('Job or editor unavailable.', 404);
    if (project.stage !== 'opening' || !project.published_at) {
      if (project.editor_id === editorId) return true;
      throw new RequestError('This job is no longer open.', 409);
    }
    const direction = isBuyer ? 'invite' : 'apply';
    const { rows: [offer] } = await query<{ direction: 'invite' | 'apply' }>(
      'SELECT direction FROM kriv_project_offers WHERE project_id=$1 AND editor_id=$2', [id, editorId], client);
    if (offer?.direction === direction) return false;
    if (note) await saveThreadMessage(id, editorId, user, note, client);
    if (!offer) {
      await query('INSERT INTO kriv_project_offers(project_id,editor_id,direction) VALUES($1,$2,$3)', [id, editorId, direction], client);
      await alertProject(isBuyer ? editorId : buyer, id, isBuyer ? 'A client invited you to a job.' : 'An editor applied to your job.', client);
      return false;
    }
    await query("UPDATE kriv_projects SET editor_id=$2,stage='brief' WHERE id=$1", [id, editorId], client);
    await appendEvent(id, 'accept', 'Client and editor agreed to the fixed project price.', client);
    await alertProject(buyer, id, 'Editor confirmed. Complete test checkout to start.', client);
    await alertProject(editorId, id, 'You’re matched. Source downloads unlock after test checkout.', client);
    return true;
  });
}

async function saveThreadMessage(id: string, editorId: string, user: LiveUser, message: string, client: DatabaseClient) {
  await query('INSERT INTO kriv_project_messages(project_id,editor_id,author_id,body) VALUES($1,$2,$3,$4)',
    [id, editorId, user.id, message], client);
}

export async function sendProjectMessage(id: string, user: LiveUser, editor: unknown, value: unknown) {
  const message = shortText(value, 1000, 'a message');
  await transaction(async client => {
    const project = await liveProject(id, client, true);
    const isBuyer = user.id === project.buyer_id;
    if (project.stage === 'opening') {
      const editorId = isBuyer ? editor : user.id;
      if (typeof editorId !== 'string' || !uuid.test(editorId) || !project.published_at) throw new RequestError('Conversation not found.', 404);
      const offer = await query('SELECT 1 FROM kriv_project_offers WHERE project_id=$1 AND editor_id=$2', [id, editorId], client);
      if (!offer.rowCount) throw new RequestError('Conversation not found.', 404);
      await saveThreadMessage(id, editorId, user, message, client);
      return;
    }
    participant(project, user);
    if (!project.editor_id || project.stage === 'declined') throw new RequestError('Conversation is closed.', 409);
    await saveThreadMessage(id, project.editor_id, user, message, client);
  });
}
