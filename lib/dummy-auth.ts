import { createHash, randomUUID } from 'node:crypto';
import { transaction, query } from './database';
import { randomToken } from './live-auth';

export const dummyLoginEnabled = () => process.env.KRIV_DUMMY_LOGIN_ENABLED === 'true';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export async function dummyLogin(value: string | undefined, role: string) {
  let pair: { client: string; editor: string } | undefined;
  try {
    const parsed = JSON.parse(Buffer.from(value ?? '', 'base64url').toString());
    if ([parsed.client, parsed.editor].every(token => typeof token === 'string' && /^[a-zA-Z0-9_-]{43}$/.test(token))) {
      const result = await query<{ google_sub: string }>(`SELECT u.google_sub FROM kriv_sessions s JOIN kriv_users u ON u.id=s.user_id
        WHERE s.token_hash IN($1,$2) AND s.expires_at>now()`, [hash(parsed.client), hash(parsed.editor)]);
      const subjects = result.rows.map(row => row.google_sub);
      if (subjects.length === 2 && subjects.every(sub => sub.startsWith('dummy:')) && subjects[0].split(':')[1] === subjects[1].split(':')[1]) pair = parsed;
    }
  } catch { /* A missing or malformed pair starts a new private test workspace. */ }
  if (!pair) {
    pair = { client: randomToken(), editor: randomToken() };
    const group = randomUUID();
    const tokens = pair;
    await transaction(async c => {
      for (const kind of ['client', 'editor'] as const) {
        const { rows: [user] } = await query<{ id: string }>('INSERT INTO kriv_users(google_sub,name,email) VALUES($1,$2,$3) RETURNING id',
          [`dummy:${group}:${kind}`, `Dummy ${kind}`, `${kind}.${group}@example.invalid`], c);
        await query("INSERT INTO kriv_sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '24 hours')", [hash(tokens[kind]), user.id], c);
        if (kind === 'editor') await query(`INSERT INTO kriv_editors(user_id,city,category,languages,amount_paise,portfolio_title,portfolio_url,about,enabled)
          VALUES($1,'Test workspace','Short-form',ARRAY['English'],100000,'Dummy testing profile','https://example.com','Dummy editor for testing real uploads, review and virtual escrow.',true)`, [user.id], c);
      }
    });
  }
  return { token: role === 'editor' ? pair.editor : pair.client, pair: Buffer.from(JSON.stringify(pair)).toString('base64url') };
}
