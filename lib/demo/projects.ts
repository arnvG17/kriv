import { editors } from '../editors';
import { isProjectAction, nextStage, stageLabels, eventLabels, type Project } from '../projects';
import { latestSubmission, validDemoMedia, type DemoRole } from './media-rules';

export const DEMO_STORAGE_KEY = 'kriv.demo.projects.v1';

/** Demo records never leave this browser and cannot become real projects. */
export function parseDemoProjects(raw: string | null): Project[] {
  try {
    const values: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(values)) return [];
    return values.filter((value): value is Project => {
      if (!value || typeof value !== 'object') return false;
      const p = value as Project;
      return typeof p.id === 'string' && p.id.startsWith('demo-') && typeof p.title === 'string' &&
        typeof p.brief === 'string' && editors.some(editor => editor.id === p.editorId) &&
        Number.isSafeInteger(p.amountPaise) && p.amountPaise > 0 && Number.isInteger(p.version) && p.version >= 0 &&
        typeof p.stage === 'string' && Object.hasOwn(stageLabels, p.stage) &&
        (p.demoMedia === undefined || validDemoMedia(p.demoMedia)) &&
        Number.isFinite(Date.parse(p.createdAt)) && Array.isArray(p.events) && p.events.every(event =>
          event && Object.hasOwn(eventLabels, event.action) && Number.isFinite(Date.parse(event.at)) &&
          (event.note === undefined || typeof event.note === 'string'));
    }).slice(0, 50);
  } catch { return []; }
}

/** Same review/version rules as the app, with simulated money and sample assets only. */
export function applyDemoAction(projects: Project[], body: Record<string, unknown>, role: DemoRole = 'client'): Project {
  const now = new Date().toISOString();
  if (body.action === 'create') {
    if (role !== 'client') throw new Error('Only the client can create a brief.');
    const editor = editors.find(item => item.id === body.editorId);
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const brief = typeof body.brief === 'string' ? body.brief.trim() : '';
    if (!editor || !title || title.length > 80 || !brief || brief.length > 1000) throw new Error('Choose an editor and enter a short title and brief.');
    return { id: `demo-${crypto.randomUUID()}`, editorId: editor.id, title, brief, amountPaise: editor.rate * 100,
      stage: 'offered', version: 0, demoMedia: { submissions: [] }, createdAt: now, events: [{ action: 'create', at: now }] };
  }
  const previous = projects.find(project => project.id === body.id);
  if (!previous || !isProjectAction(body.action)) throw new Error('Demo project not found.');
  if (body.action === 'submit') throw new Error('Deposit a preview and clean final using the editor delivery form.');
  const editorAction = ['accept', 'decline'].includes(body.action);
  if (body.action !== 'dispute' && (editorAction ? role !== 'editor' : role !== 'client')) throw new Error('Switch to the correct role for this action.');
  if (body.action === 'fund' && !previous.demoMedia?.source) throw new Error('Deposit source footage before funding this demo job.');
  if (body.action === 'approve' && !latestSubmission(previous)) throw new Error('Both delivery files must be deposited before approval.');
  const stage = nextStage(previous, body.action, body.version);
  if (!stage) throw new Error('This action is no longer available. Open the latest project version.');
  const note = typeof body.note === 'string' ? body.note.trim() : '';
  if (note.length > 1000 || (['revise', 'dispute'].includes(body.action) && !note)) throw new Error('Enter a note of up to 1,000 characters.');
  return { ...previous, stage,
    events: [...previous.events, { action: body.action, at: now, ...(note ? { note } : {}) }] };
}
