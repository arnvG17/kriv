import { query, transaction } from './database';
import { RequestError } from './http';
import type { LiveUser } from './live-auth';
import { liveProject, participant, shortText, uuid } from './live-projects';

export async function saveReviewNote(id: string, user: LiveUser, body: Record<string, unknown>) {
  await transaction(async client => {
    const project = await liveProject(id, client, true);
    const role = participant(project, user);
    if (body.action === 'add-note') {
      if (role !== 'buyer' || project.stage !== 'review' || body.version !== project.version) {
        throw new RequestError('Add feedback to the latest version while it is in review.', 409);
      }
      const text = shortText(body.text, 1000, 'feedback');
      if (typeof body.seconds !== 'number' || !Number.isFinite(body.seconds) || body.seconds < 0 || body.seconds > 86400) {
        throw new RequestError('Choose a valid playback time.');
      }
      await query(`INSERT INTO kriv_review_notes(project_id,version,author_id,seconds,body) VALUES($1,$2,$3,$4,$5)`,
        [id, project.version, user.id, Math.round(body.seconds * 1000) / 1000, text], client);
    } else {
      if (role !== 'editor' || !['review','revision'].includes(project.stage)) throw new RequestError('Only the assigned editor can address feedback on an active review.', 403);
      if (typeof body.noteId !== 'string' || !uuid.test(body.noteId) || typeof body.resolved !== 'boolean') throw new RequestError('Choose a feedback note.');
      const result = await query('UPDATE kriv_review_notes SET resolved=$3 WHERE id=$1 AND project_id=$2 AND version=$4',
        [body.noteId, id, body.resolved, project.version], client);
      if (!result.rowCount) throw new RequestError('The note belongs to another version or no longer exists.', 409);
    }
  });
}
