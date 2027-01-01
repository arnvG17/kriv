import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { Pool } from '@neondatabase/serverless';
import { createLiveProject } from '../lib/live-projects';

test('dummy projects reject a different workspace, a real account, or missing identity before any write', async () => {
  const saved = process.env.DATABASE_URL;
  process.env.DATABASE_URL = 'postgresql://test:fake@ep-example.neon.tech/kriv';
  let subjects: { buyer_sub: string; editor_sub: string }[] = [];
  const db = mock.method(Pool.prototype, 'query', async (sql: string) => {
    assert.ok(sql.startsWith('SELECT'), 'Rejected identity must not cause a write');
    return { rows: subjects };
  });
  const user = { id: '11111111-1111-1111-1111-111111111111', name: 'Dummy client', email: 'client@example.invalid' };
  const body = { editorId: '22222222-2222-2222-2222-222222222222', title: 'Test', brief: 'Test brief' };
  try {
    for (const pair of [
      { buyer_sub: 'dummy:first:client', editor_sub: 'dummy:second:editor' },
      { buyer_sub: 'dummy:first:client', editor_sub: 'google-editor' },
      { buyer_sub: 'google-client', editor_sub: 'dummy:first:editor' },
    ]) {
      subjects = [pair];
      await assert.rejects(createLiveProject(user, body), /dummy workspace/);
    }
    subjects = [];
    await assert.rejects(createLiveProject(user, body), /available editor/);
  } finally {
    db.mock.restore();
    if (saved === undefined) delete process.env.DATABASE_URL; else process.env.DATABASE_URL = saved;
  }
});
