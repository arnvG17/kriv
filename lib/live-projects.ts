import type { DatabaseClient as PoolClient } from './database';
import { query, transaction } from './database';
import { categories, type Editor } from './editors';
import { RequestError } from './http';
import type { LiveUser } from './live-auth';
import { nextStage, type Project, type ProjectAction, type ProjectEvent, type Stage } from './projects';

export const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
export type LiveProject = {
  id: string; buyer_id: string; editor_id: string | null; title: string; brief: string; source_url: string | null; source_upload_id: string | null;
  amount_paise: number; seller_paise: number; linked_account: string | null; stage: Stage; version: number;
  order_id: string | null; payment_id: string | null; transfer_id: string | null; refund_id: string | null;
  settlement: Project['settlement'] | null; hold_until: Date | null; order_attempted_at: Date | null; created_at: Date;
  payment_mode: 'live' | 'simulated'; simulated_funded_at: Date | null; simulated_released_at: Date | null;
  approved_version: number | null; approved_final_id: string | null;
  published_at: Date | null;
};

type EditorRow = { user_id: string; name: string; city: string; category: string; languages: string[]; amount_paise: number;
  portfolio_title: string; portfolio_url: string; about: string; enabled: boolean };
const editorQuery = 'SELECT e.*, u.name FROM kriv_editors e JOIN kriv_users u ON u.id=e.user_id';

function editorFrom(row: EditorRow): Editor {
  const cover = Math.max(0, categories.findIndex(item => item === row.category) - 1);
  return { id: row.user_id, name: row.name, city: row.city, category: row.category, languages: row.languages,
    initials: row.name.split(/\s+/).slice(0, 2).map(word => word[0]).join('').toUpperCase(), rate: row.amount_paise / 100,
    portfolio: row.portfolio_title, portfolioUrl: row.portfolio_url, about: row.about, cover, color: ['sand', 'lilac', 'peach'][cover % 3] };
}

export async function directory(user: LiveUser) {
  const { rows: [identity] } = await query<{ google_sub: string }>('SELECT google_sub FROM kriv_users WHERE id=$1', [user.id]);
  const prefix = identity?.google_sub.startsWith('dummy:') ? `dummy:${identity.google_sub.split(':')[1]}:%` : null;
  const result = await query<EditorRow>(`${editorQuery} WHERE e.enabled AND ${prefix ? 'u.google_sub LIKE $1' : "u.google_sub NOT LIKE 'dummy:%'"} ORDER BY e.updated_at DESC LIMIT 150`, prefix ? [prefix] : []);
  return result.rows.map(editorFrom);
}

export async function editorProfile(userId: string) {
  const result = await query<EditorRow>(`${editorQuery} WHERE e.user_id=$1`, [userId]);
  const row = result.rows[0];
  return row ? { ...editorFrom(row), enabled: row.enabled } : null;
}

export function safeUrl(value: unknown, optional = false) {
  if (optional && (value === undefined || value === '')) return null;
  if (typeof value !== 'string' || value.length > 1500) throw new RequestError('Enter a valid HTTPS link.');
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error();
    return url.href;
  } catch { throw new RequestError('Enter a valid HTTPS link.'); }
}

export function shortText(value: unknown, max: number, name: string) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text || text.length > max) throw new RequestError(`Enter ${name} of up to ${max} characters.`);
  return text;
}

export async function saveEditorProfile(userId: string, body: Record<string, unknown>) {
  const city = shortText(body.city, 70, 'a city');
  const category = shortText(body.category, 30, 'an editing specialty');
  if (!categories.slice(1).some(item => item === category)) throw new RequestError('Choose an editing specialty.');
  const spoken = [...new Set(shortText(body.languages, 150, 'your languages').split(',').map(item => item.trim()).filter(Boolean))];
  if (!spoken.length || spoken.length > 6 || spoken.some(item => item.length > 40)) throw new RequestError('Enter up to six comma-separated languages.');
  const rate = Number(body.rate);
  if (!Number.isInteger(rate) || rate < 500 || rate > 100000) throw new RequestError('Enter a price from ₹500 to ₹1,00,000.');
  const title = shortText(body.portfolio, 80, 'a portfolio title');
  const portfolio = safeUrl(body.portfolioUrl);
  const about = shortText(body.about, 650, 'a short profile');
  await query(`INSERT INTO kriv_editors(user_id,city,category,languages,amount_paise,portfolio_title,portfolio_url,about,enabled)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true) ON CONFLICT(user_id) DO UPDATE SET city=excluded.city,category=excluded.category,
    languages=excluded.languages,amount_paise=excluded.amount_paise,portfolio_title=excluded.portfolio_title,
    portfolio_url=excluded.portfolio_url,about=excluded.about,enabled=true,updated_at=now()`, [userId, city, category, spoken, rate * 100, title, portfolio, about]);
  return editorProfile(userId);
}

export async function liveProject(id: string, client?: PoolClient, lock = false) {
  if (!uuid.test(id)) throw new RequestError('Project not found.', 404);
  const result = await query<LiveProject>(`SELECT * FROM kriv_projects WHERE id=$1${lock ? ' FOR UPDATE' : ''}`, [id], client);
  if (!result.rows[0]) throw new RequestError('Project not found.', 404);
  return result.rows[0];
}

export function participant(row: LiveProject, user: LiveUser, role?: 'buyer' | 'editor') {
  const actual = row.buyer_id === user.id ? 'buyer' : row.editor_id === user.id ? 'editor' : null;
  if (!actual || (role && role !== actual)) throw new RequestError('Project not found.', 404);
  return actual;
}

export async function appendEvent(id: string, action: ProjectEvent['action'], note: string | null, client: PoolClient) {
  await query('INSERT INTO kriv_events(project_id,action,note) VALUES ($1,$2,$3)', [id, action, note], client);
}

export const allowsMockSource = (project: LiveProject) => project.payment_mode === 'simulated';

export const threadMessagesSql = `COALESCE((SELECT json_agg(message ORDER BY id) FROM (
    SELECT m.id,json_build_object('id',m.id::text,'author',a.name,'authorId',m.author_id,'body',m.body,'at',m.created_at) AS message
    FROM kriv_project_messages m JOIN kriv_users a ON a.id=m.author_id
    WHERE m.project_id=p.id AND m.editor_id=thread.editor_id ORDER BY m.id DESC LIMIT 100
  ) recent_messages),'[]')`;

export async function liveProjects(user: LiveUser): Promise<Project[]> {
  const { rows } = await query<LiveProject & { editor_name: string | null; buyer_name: string; events: ProjectEvent[];
    offers: NonNullable<Project['offers']>; messages: NonNullable<Project['messages']>;
    source_files: NonNullable<Project['sourceFiles']>; submissions: NonNullable<Project['submissions']>; notes: NonNullable<Project['notes']> }>(`SELECT p.*,u.name as editor_name,b.name as buyer_name,
    COALESCE((SELECT json_agg(json_build_object('action',e.action,'note',e.note,'at',e.at) ORDER BY e.id) FROM kriv_events e WHERE e.project_id=p.id),'[]') AS events,
    COALESCE((SELECT json_agg(json_build_object('id',a.id,'name',COALESCE(a.original_name,'Source file'),'size',a.expected_size,'type',a.content_type,'mock',a.storage_provider='mock') ORDER BY a.created_at)
      FROM kriv_uploads a WHERE a.project_id=p.id AND a.kind='source' AND a.generation IS NOT NULL),'[]') AS source_files,
    COALESCE((SELECT json_agg(json_build_object('version',s.version,'previewName',COALESCE(v.original_name,'Review copy'),'finalName',COALESCE(f.original_name,'Final export'),'finalSize',f.expected_size,'submittedAt',s.submitted_at) ORDER BY s.version)
      FROM kriv_submissions s JOIN kriv_uploads v ON v.id=s.preview_id JOIN kriv_uploads f ON f.id=s.final_id WHERE s.project_id=p.id),'[]') AS submissions,
    COALESCE((SELECT json_agg(json_build_object('id',n.id,'version',n.version,'seconds',n.seconds,'text',n.body,'resolved',n.resolved,'author',a.name,'at',n.created_at) ORDER BY n.created_at,n.id)
      FROM kriv_review_notes n JOIN kriv_users a ON a.id=n.author_id WHERE n.project_id=p.id),'[]') AS notes,
    CASE WHEN p.stage='opening' AND p.buyer_id=$1 THEN COALESCE((
      SELECT json_agg(json_build_object('editorId',thread.editor_id,'editorName',person.name,'direction',thread.direction,'messages',${threadMessagesSql}) ORDER BY thread.created_at DESC)
      FROM kriv_project_offers thread JOIN kriv_users person ON person.id=thread.editor_id WHERE thread.project_id=p.id
    ),'[]') ELSE '[]' END AS offers,
    (SELECT ${threadMessagesSql} FROM (SELECT p.editor_id) thread) AS messages
    FROM kriv_projects p LEFT JOIN kriv_users u ON u.id=p.editor_id JOIN kriv_users b ON b.id=p.buyer_id
    WHERE p.buyer_id=$1 OR p.editor_id=$1 ORDER BY p.created_at DESC LIMIT 100`, [user.id]);
  return rows.map(row => {
    const relationship = participant(row, user);
    const canSeeSource = relationship === 'buyer' || editorCanAccessSource(row);
    return { id: row.id, editorId: row.editor_id, editorName: row.editor_name ?? undefined, title: row.title, brief: row.brief, amountPaise: row.amount_paise,
      stage: row.stage, version: row.version, createdAt: row.created_at.toISOString(), events: row.events, relationship, sellerPaise: row.seller_paise,
      settlement: row.settlement ?? undefined, holdUntil: row.hold_until?.toISOString(), sourceUrl: canSeeSource ? row.source_url ?? undefined : undefined,
      hasSource: !!row.source_upload_id, buyerName: row.buyer_name, paymentMode: row.payment_mode,
      fundedAt: row.simulated_funded_at?.toISOString(), releasedAt: row.simulated_released_at?.toISOString(), approvedVersion: row.approved_version ?? undefined,
      canUseMockSource: relationship === 'buyer' && allowsMockSource(row) && !row.source_upload_id,
      publishedAt: row.published_at?.toISOString(), offers: row.offers, messages: row.messages,
      sourceFiles: canSeeSource ? row.source_files : [], submissions: row.submissions, notes: row.notes };
  });
}

export function editorCanAccessSource(project: LiveProject) {
  if (project.payment_mode === 'simulated') return !!project.simulated_funded_at &&
    ['funded','review','revision','released'].includes(project.stage) && ['held','settled'].includes(project.settlement ?? '');
  return !!project.transfer_id && ['held', 'releasing', 'pending', 'settled'].includes(project.settlement ?? '') &&
    ['funded', 'review', 'revision', 'releasing', 'released'].includes(project.stage);
}

export async function createLiveProject(user: LiveUser, body: Record<string, unknown>) {
  const title = shortText(body.title, 80, 'a project title');
  const brief = shortText(body.brief, 1000, 'a project brief');
  const source = safeUrl(body.sourceUrl, true);
  const bps = Number(process.env.KRIV_COMMISSION_BPS ?? '1200');
  if (!Number.isInteger(bps) || bps < 0 || bps > 3000) throw new Error('Commission must be between 0 and 3000 basis points.');
  if (body.opening === true) {
    const rupees = typeof body.price === 'string' && /^\d+$/.test(body.price) ? Number(body.price) : body.price;
    if (typeof rupees !== 'number' || !Number.isInteger(rupees) || rupees < 500 || rupees > 100000) {
      throw new RequestError('Set a project price between ₹500 and ₹1,00,000.');
    }
    return transaction(async client => {
      const amount = rupees * 100;
      const { rows: [project] } = await query<{ id: string }>(`INSERT INTO kriv_projects
        (buyer_id,title,brief,source_url,amount_paise,seller_paise,stage,payment_mode)
        VALUES($1,$2,$3,$4,$5,$6,'opening','simulated') RETURNING id`,
      [user.id, title, brief, source, amount, amount - Math.round(amount * bps / 10000)], client);
      await appendEvent(project.id, 'create', null, client);
      return project.id;
    });
  }
  const editor = body.editorId;
  if (typeof editor !== 'string' || !uuid.test(editor) || editor === user.id) throw new RequestError('Choose an available editor.');
  const identities = await query<{ buyer_sub: string; editor_sub: string }>(
    'SELECT b.google_sub AS buyer_sub,e.google_sub AS editor_sub FROM kriv_users b JOIN kriv_users e ON e.id=$2 WHERE b.id=$1', [user.id, editor]);
  const buyerSubject = identities.rows[0]?.buyer_sub;
  const editorSubject = identities.rows[0]?.editor_sub;
  if (!buyerSubject || !editorSubject) throw new RequestError('Choose an available editor.', 404);
  if ((buyerSubject.startsWith('dummy:') || editorSubject.startsWith('dummy:')) &&
    (!buyerSubject.startsWith('dummy:') || !editorSubject.startsWith('dummy:') || buyerSubject.split(':')[1] !== editorSubject.split(':')[1])) {
    throw new RequestError('Choose an editor in your dummy workspace.', 403);
  }
  return transaction(async client => {
    const result = await query<{ id: string }>(`INSERT INTO kriv_projects(buyer_id,editor_id,title,brief,source_url,amount_paise,seller_paise,linked_account,stage,payment_mode)
      SELECT $1,user_id,$3,$4,$5,amount_paise,amount_paise-round(amount_paise*$6::numeric/10000)::integer,NULL,'offered','simulated'
      FROM kriv_editors WHERE user_id=$2 AND enabled RETURNING id`, [user.id, editor, title, brief, source, bps], client);
    const id = result.rows[0]?.id;
    if (!id) throw new RequestError('This editor is currently unavailable.', 409);
    await appendEvent(id, 'create', null, client);
    return id;
  });
}

export async function liveProjectAction(user: LiveUser, id: string, action: ProjectAction, version: unknown, value: unknown) {
  const role = action === 'accept' || action === 'decline' ? 'editor' : action === 'dispute' ? undefined : 'buyer';
  if (!['accept', 'decline', 'revise', 'approve', 'dispute'].includes(action)) throw new RequestError('Use the corresponding project action.');
  const note = action === 'revise' || action === 'dispute' ? shortText(value, 1000, 'a note') : null;
  await transaction(async client => {
    const row = await liveProject(id, client, true);
    participant(row, user, role);
    if (action === 'approve' && row.payment_mode === 'simulated') throw new RequestError('Use the verified escrow approval operation.', 409);
    const target = nextStage(row, action, version);
    if (!target) throw new RequestError('The project changed. Refresh and check the latest version.', 409);
    if (action === 'approve' && (row.settlement !== 'held' || !row.hold_until || row.hold_until <= new Date())) {
      throw new RequestError('The payment hold needs review before release.', 409);
    }
    const stage = action === 'approve' ? 'releasing' : target;
    await query(`UPDATE kriv_projects SET stage=$2,settlement=CASE WHEN $2='releasing' THEN 'releasing' ELSE settlement END WHERE id=$1`, [id, stage], client);
    await appendEvent(id, action, note, client);
    if (action === 'approve') await query(`INSERT INTO kriv_outbox(project_id,operation) VALUES ($1,'release')`, [id], client);
  });
}
