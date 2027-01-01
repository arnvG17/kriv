'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, CheckCircle2, Clock3, Download, ExternalLink, FileVideo, FolderOpen, LockKeyhole, Plus, RefreshCw, Search, ShieldCheck, Upload, X } from 'lucide-react';
import { postJson, ProfileForm, UploadPanel } from '../app/live-client';
import { rupees, type Editor } from '../lib/editors';
import { eventLabels, stageLabels, type Project } from '../lib/projects';

type Account = { user: { id: string; name: string; email: string }; editors: Editor[]; profile: (Editor & { enabled: boolean }) | null };
type Tab = 'review' | 'files' | 'brief' | 'activity';
type Mutation = (body: Record<string, unknown>) => Promise<boolean>;
const tabs: Tab[] = ['review', 'files', 'brief', 'activity'];
const formatDate = (value: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(value));
const money = (paise: number) => rupees.format(paise / 100);
const bytes = (size: number) => size >= 1024 ** 3 ? `${(size / 1024 ** 3).toFixed(1)} GB` : `${(size / 1024 ** 2).toFixed(1)} MB`;
const timecode = (value: number) => `${Math.floor(value / 60).toString().padStart(2, '0')}:${Math.floor(value % 60).toString().padStart(2, '0')}`;
const projectUrl = (id: string, tab: Tab = 'review') => `/app?project=${encodeURIComponent(id)}&tab=${tab}`;

async function readJson<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: 'no-store' });
  if (response.status === 401) { window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`); throw new Error('Please sign in again.'); }
  const data = await response.json().catch(() => null);
  if (!data || !response.ok) throw new Error(data?.error || 'The workspace could not load. Please retry.');
  return data;
}

function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="modal work-modal" aria-labelledby="work-modal-title" onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <div className="modal-body"><div className="modal-heading"><h2 id="work-modal-title">{title}</h2><button className="icon-button" onClick={close} aria-label="Close dialog"><X size={20}/></button></div>{children}</div>
  </dialog>;
}

export function Workspace() {
  const router = useRouter();
  const search = useSearchParams();
  const role = search.get('role') === 'editor' ? 'editor' : 'client';
  const selectedId = search.get('project');
  const view = search.get('view') === 'editors' ? 'editors' : 'projects';
  const tab: Tab = tabs.includes(search.get('tab') as Tab) ? search.get('tab') as Tab : 'review';
  const [account, setAccount] = useState<Account | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [synced, setSynced] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState(role === 'editor' ? 'editing' : 'hiring');
  useEffect(() => { setFilter(role === 'editor' ? 'editing' : 'hiring'); }, [role]);
  const [dialog, setDialog] = useState<'new' | 'account' | 'profile' | 'checkout' | 'approve' | 'revision' | null>(null);
  const [chosenEditor, setChosenEditor] = useState('');
  const generation = useRef(0);
  const locked = busy || uploading;
  const selected = projects.find(item => item.id === selectedId);

  const refresh = useCallback(async () => {
    const current = generation.current;
    const [workspace, saved] = await Promise.all([readJson<Account>('/api/workspace'), readJson<{ projects: Project[] }>('/api/projects')]);
    if (current !== generation.current) return;
    setAccount(workspace); setProjects(saved.projects); setSynced(new Date().toISOString()); setError('');
  }, []);

  useEffect(() => { void refresh().catch(reason => setError(reason.message)).finally(() => setReady(true)); }, [refresh]);
  useEffect(() => {
    if (locked) return;
    const update = () => { if (document.visibilityState === 'visible') void refresh().catch(reason => setError(reason.message)); };
    const timer = window.setInterval(update, selectedId ? 15000 : 30000);
    window.addEventListener('focus', update);
    return () => { window.clearInterval(timer); window.removeEventListener('focus', update); };
  }, [locked, selectedId, refresh]);
  useEffect(() => {
    if (!uploading) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [uploading]);

  const roleUrl = (value: string) => { const url = new URL(value, window.location.origin); if (!url.searchParams.has('role')) url.searchParams.set('role', role); return url.pathname + url.search; };
  const mutate: Mutation = async body => {
    if (locked) return false;
    setBusy(true); setError(''); generation.current += 1;
    try {
      const result = await postJson<{ project: Project }>('/api/projects', { id: selected?.id, version: selected?.version, ...body });
      setProjects(previous => [result.project, ...previous.filter(item => item.id !== result.project.id)]);
      setSynced(new Date().toISOString());
      if (body.action === 'create') router.push(roleUrl(projectUrl(result.project.id, 'files')));
      return true;
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'The change could not be saved.';
      await refresh().catch(() => {});
      setError(message);
      return false;
    } finally { setBusy(false); }
  };
  const closeDialog = () => { if (!locked) setDialog(null); };
  const go = (url: string) => { if (!locked) { setError(''); if (!url.includes('project=')) setQuery(''); router.push(roleUrl(url)); } };
  const newProject = (editor = '') => { setChosenEditor(editor); setDialog('new'); };

  return <div className="work-app" data-role={role}>
    <header className="work-header"><div className="work-header-inner">
      <button className="work-brand" disabled={locked} onClick={() => go('/app')}>kriv<span>.</span></button>
      <nav aria-label="Main navigation"><button disabled={locked} className={view === 'projects' ? 'active' : ''} onClick={() => go('/app')}>Projects</button>{role === 'client' ? <button disabled={locked} className={view === 'editors' ? 'active' : ''} onClick={() => go('/app?view=editors')}>Find editors</button> : <button disabled={locked || !account} onClick={() => setDialog('profile')}>My editor profile</button>}</nav>
      <div className="work-role-switch" role="group" aria-label="Workspace role"><button disabled={locked} aria-pressed={role === 'client'} onClick={() => go('/app?role=client')}>Client Studio</button><button disabled={locked} aria-pressed={role === 'editor'} onClick={() => go('/app?role=editor')}>Editor Desk</button></div>
      <button className="work-account" disabled={locked || !account} onClick={() => setDialog('account')}>{account?.user.name.split(' ')[0] || 'Account'}</button>
    </div></header>
    <main className="work-main">
      {error && <div className="work-error" role="alert"><span>{error}</span><button disabled={locked} onClick={() => void refresh().catch(reason => setError(reason.message))}><RefreshCw size={15}/>Retry</button></div>}
      {!ready && <div className="work-empty" role="status"><RefreshCw size={24}/><h1>Opening your workspace…</h1><p>Loading saved projects and files.</p></div>}
      {ready && !account && <div className="work-empty"><h1>Workspace unavailable</h1><p>Your saved data could not be loaded. Retry the connection above.</p></div>}
      {ready && account && selectedId && !selected && <div className="work-empty"><FolderOpen size={30}/><h1>Project not found</h1><p>It may belong to another account.</p><button className="button button-dark" onClick={() => go('/app')}>Back to projects</button></div>}
      {ready && account && !selectedId && view === 'projects' && <>
        <div className="work-heading"><div><span className="eyebrow">{role === 'editor' ? 'YOUR CRAFT. YOUR SPACE.' : 'YOUR IDEAS. IN GOOD HANDS.'}</span><h1>{role === 'editor' ? 'Editor Desk' : 'Client Studio'}</h1><p>{role === 'editor' ? 'Your commissions, your cuts and your next creative chapter.' : 'Your footage, your collaborators and your next big idea.'}</p></div>{role === 'client' ? <button className="button button-dark" onClick={() => newProject()}><Plus size={17}/>New project</button> : <button className="button button-dark" onClick={() => setDialog('profile')}>My editor profile<ArrowRight size={17}/></button>}</div>
        <div className="work-toolbar"><label className="work-search"><Search size={17}/><input aria-label="Search projects" placeholder="Search your projects" value={query} onChange={event => setQuery(event.target.value)}/></label><select aria-label="Filter projects" value={filter} onChange={event => setFilter(event.target.value)}><option value="all">All projects</option><option value="hiring">I'm hiring</option><option value="editing">I'm editing</option><option value="completed">Completed</option></select></div>
        <div className="work-projects">{projects.filter(project => project.title.toLowerCase().includes(query.toLowerCase()) && (filter === 'all' || filter === 'hiring' && project.relationship === 'buyer' || filter === 'editing' && project.relationship === 'editor' || filter === 'completed' && project.stage === 'released')).map(project => <button className="work-project-row" key={project.id} onClick={() => go(projectUrl(project.id, project.version ? 'review' : 'files'))}>
          <span className="work-file-icon"><FileVideo size={24}/></span><span className="work-project-title"><strong>{project.title}</strong><small>{project.relationship === 'editor' ? `Editing for ${project.buyerName}` : `With ${project.editorName}`} · {money(project.amountPaise)}{project.version > 0 && ` · v${project.version}`}</small></span><span className={`work-status work-status-${project.stage}`}>{stageLabels[project.stage]}</span><ArrowRight size={18}/>
        </button>)}</div>
        {!projects.length && <div className="work-empty"><FolderOpen size={32}/><h2>{role === 'editor' ? 'The next great cut is yours.' : 'Your next project starts here.'}</h2><p>{role === 'editor' ? 'Publish your editor profile so clients can discover your work and send you a brief.' : 'Create a project with an editor, then upload the footage.'}</p><button className="button button-dark" onClick={() => role === 'editor' ? setDialog('profile') : newProject()}>{role === 'editor' ? 'Set up my profile' : 'Create project'}</button></div>}
        {!!projects.length && !projects.some(project => project.title.toLowerCase().includes(query.toLowerCase()) && (filter === 'all' || filter === 'hiring' && project.relationship === 'buyer' || filter === 'editing' && project.relationship === 'editor' || filter === 'completed' && project.stage === 'released')) && <p className="work-empty">No projects match these filters.</p>}
      </>}
      {ready && account && !selectedId && view === 'editors' && <>
        <div className="work-heading"><div><span className="eyebrow">FIND YOUR COLLABORATOR</span><h1>Find editors</h1><p>Real people, their work, and a project price.</p></div><button className="button button-outline" onClick={() => setDialog('profile')}>{account.profile ? 'Edit my profile' : 'List myself as an editor'}</button></div>
        <label className="work-search"><Search size={17}/><input aria-label="Search editors" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name, city, language, or specialty"/></label>
        <div className="work-editors">{account.editors.filter(editor => [editor.name, editor.city, editor.category, ...editor.languages].join(' ').toLowerCase().includes(query.toLowerCase())).map(editor => <article className="work-editor" key={editor.id}>
          <span className="work-avatar">{editor.initials}</span><div><h2>{editor.name}</h2><p>{editor.city} · {editor.languages.join(', ')}</p></div><span className="work-specialty">{editor.category}</span><p>{editor.about}</p><a className="text-button" href={editor.portfolioUrl} target="_blank" rel="noopener noreferrer">{editor.portfolio}<ExternalLink size={14}/></a><div className="work-editor-footer"><strong>{money(editor.rate * 100)}</strong>{editor.id !== account.user.id && <button className="button button-dark" onClick={() => newProject(editor.id)}>Start project</button>}</div>
        </article>)}</div>
        {!account.editors.length && <div className="work-empty"><h2>No editors listed yet.</h2><p>Editors can sign in and publish a profile to receive projects.</p><button className="button button-dark" onClick={() => setDialog('profile')}>Create my editor profile</button></div>}
      </>}
      {selected && <>
        <button className="text-button work-back" disabled={locked} onClick={() => go('/app')}><ArrowLeft size={16}/>Projects</button>
        <div className="work-heading"><div><h1>{selected.title}</h1><p>{selected.buyerName} <span className="work-dot">/</span> {selected.editorName} <span className="work-dot">·</span> {selected.relationship === 'editor' ? 'You are the editor' : 'You are the client'}</p></div><span className={`work-status work-status-${selected.stage}`}>{stageLabels[selected.stage]}</span></div>
        {selected.paymentMode === 'simulated' ? <EscrowTrack project={selected}/> : <p className="work-callout">This earlier project has provider-backed payment records. New real-money transactions are disabled.</p>}
        <nav className="work-tabs" aria-label="Project sections">{tabs.map(item => <button key={item} disabled={locked} aria-current={tab === item ? 'page' : undefined} className={tab === item ? 'active' : ''} onClick={() => go(projectUrl(selected.id, item))}>{item[0].toUpperCase() + item.slice(1)}{item === 'review' && selected.version > 0 && <span>v{selected.version}</span>}</button>)}</nav>
        {tab === 'review' && <ReviewRoom key={selected.id} project={selected} busy={locked} mutate={mutate} openFiles={() => go(projectUrl(selected.id, 'files'))}/>}
        {tab === 'files' && <ProjectFiles key={selected.id} project={selected} onDone={refresh} onBusyChange={setUploading}/>}
        {tab === 'brief' && <div className="work-card work-brief"><h2>Project brief</h2><p>{selected.brief}</p><dl><dt>Project price</dt><dd>{money(selected.amountPaise)}</dd><dt>Editor's share</dt><dd>{money(selected.sellerPaise ?? selected.amountPaise)}</dd><dt>Platform share</dt><dd>{money(selected.amountPaise - (selected.sellerPaise ?? selected.amountPaise))}</dd><dt>Created</dt><dd>{formatDate(selected.createdAt)}</dd></dl>{selected.sourceUrl && <a href={selected.sourceUrl} target="_blank" rel="noopener noreferrer">Additional source link<ExternalLink size={14}/></a>}</div>}
        {tab === 'activity' && <div className="work-card"><h2>Project activity</h2><ol className="work-activity">{[...selected.events].reverse().map((event, index) => <li key={`${event.at}-${index}`}><CheckCircle2 size={17}/><div><strong>{event.action === 'fund' && selected.paymentMode === 'simulated' ? 'Test payment held' : event.action === 'approve' && selected.paymentMode === 'simulated' ? 'Final approved · test payout released' : eventLabels[event.action]}</strong>{event.note && <p>{event.note}</p>}<time dateTime={event.at}>{formatDate(event.at)}</time></div></li>)}</ol></div>}
        <ProjectAction project={selected} busy={locked} mutate={mutate} open={setDialog} openFiles={() => go(projectUrl(selected.id, 'files'))}/>
      </>}
      {synced && <footer className="work-sync"><span>{uploading ? 'Uploading actual files to private storage…' : `Last synced ${new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' }).format(new Date(synced))}`}</span><button disabled={locked} className="text-button" onClick={() => void refresh().catch(reason => setError(reason.message))}><RefreshCw size={13}/>Refresh</button></footer>}
    </main>
    {dialog === 'account' && account && <Modal title={account.user.name} close={closeDialog}><p className="quiet">{account.user.email}</p>{account.user.email.endsWith('@example.invalid') && <form action="/api/auth/dummy" method="post" className="form-stack"><button className="button button-dark" name="role" value="client">Switch to dummy client</button><button className="button button-outline" name="role" value="editor">Switch to dummy editor</button></form>}<button className="button button-outline" onClick={() => setDialog('profile')}>{account.profile ? 'Edit editor profile' : 'Work as an editor'}</button><form action="/api/auth/logout" method="post"><button className="text-button" type="submit">Sign out</button></form></Modal>}
    {dialog === 'profile' && account && <Modal title="Your editor profile" close={closeDialog}><ProfileForm profile={account.profile} onSave={async () => { await refresh(); setDialog(null); }}/></Modal>}
    {dialog === 'new' && account && <Modal title="New project" close={closeDialog}>
      {!account.editors.some(editor => editor.id !== account.user.id) ? <><p>No other editors are listed yet. Have your editor sign in and create their profile, then refresh the directory.</p><button className="button button-outline" onClick={async () => { try { await refresh(); } catch (reason) { setError((reason as Error).message); } }}>Refresh editors</button></> : <form className="form-stack" onSubmit={async event => { event.preventDefault(); if (await mutate({ ...Object.fromEntries(new FormData(event.currentTarget)), action: 'create' })) setDialog(null); }}>
        <label className="form-field">Editor<select name="editorId" value={chosenEditor} onChange={event => setChosenEditor(event.target.value)} required><option value="" disabled>Choose an editor</option>{account.editors.filter(editor => editor.id !== account.user.id).map(editor => <option key={editor.id} value={editor.id}>{editor.name} · {money(editor.rate * 100)}</option>)}</select></label>
        <label className="form-field">Project title<input name="title" placeholder="e.g. Cafe launch reels" required maxLength={80}/></label><label className="form-field">Brief<textarea name="brief" rows={4} maxLength={1000} required placeholder="What should the editor deliver? Include format, style, and deadline."/></label>
        <p className="quiet">Upload the footage next. Checkout happens after your editor accepts.</p>{error && <p role="alert" className="error">{error}</p>}<button className="button button-dark" disabled={locked} type="submit">{busy ? 'Saving…' : 'Create project'}</button>
      </form>}
    </Modal>}
    {dialog === 'checkout' && selected && <Modal title="Pay into escrow" close={closeDialog}><span className="work-test-label"><ShieldCheck size={15}/>Escrow simulation · no real money</span><p>For <strong>{selected.title}</strong> with {selected.editorName}</p><strong className="work-checkout-total">{money(selected.amountPaise)}</strong><p>Your test payment is held while the editor works. The editor receives their share only after the final is stored and you approve it.</p><div className="work-summary"><span>Client pays now</span><strong>{money(selected.amountPaise)}</strong><span>Editor receives after approval</span><strong>{money(selected.sellerPaise ?? selected.amountPaise)}</strong></div>{error && <p role="alert" className="error">{error}</p>}<button className="button button-dark" disabled={locked} onClick={async () => { if (await mutate({ action: 'fund' })) setDialog(null); }}>{busy ? 'Saving payment…' : `Simulate payment of ${money(selected.amountPaise)}`}</button><button className="text-button" disabled={locked} onClick={closeDialog}>Cancel</button></Modal>}
    {dialog === 'approve' && selected && <Modal title={`Approve version ${selected.version}`} close={closeDialog}><p>Approve this version and unlock its clean final. Kriv will verify that the actual final is still in storage before recording the editor's simulated payout.</p><p className="work-test-label">No real money moves.</p>{error && <p role="alert" className="error">{error}</p>}<button className="button button-dark" disabled={locked} onClick={async () => { if (await mutate({ action: 'approve' })) setDialog(null); }}>{busy ? 'Verifying final…' : `Approve v${selected.version} and release test payment`}</button></Modal>}
    {dialog === 'revision' && selected && <Modal title="Request changes" close={closeDialog}><form className="form-stack" onSubmit={async event => { event.preventDefault(); if (await mutate({ action: 'revise', note: new FormData(event.currentTarget).get('note') })) setDialog(null); }}><p>Your timestamped notes remain attached to version {selected.version}. Payment stays held during revisions.</p><label className="form-field">Revision summary<textarea name="note" rows={3} required maxLength={1000} placeholder="Summarise what the next cut should change."/></label>{error && <p className="error" role="alert">{error}</p>}<button className="button button-dark" disabled={locked} type="submit">Send revision request</button></form></Modal>}
  </div>;
}

function EscrowTrack({ project }: { project: Project }) {
  return <section className="work-escrow" aria-label="Simulated escrow progress"><div><ShieldCheck size={17}/><strong>Escrow</strong><span className="work-test-label">Simulation · no real money</span></div><ol><li className={project.fundedAt ? 'done' : ''}><span>{project.fundedAt ? <Check size={14}/> : '1'}</span><div><strong>Client pays {money(project.amountPaise)}</strong><small>{project.fundedAt ? 'Test payment received and held' : 'After editor accepts the brief'}</small></div></li><ArrowRight size={17} aria-hidden="true"/><li className={project.releasedAt ? 'done' : ''}><span>{project.releasedAt ? <Check size={14}/> : '2'}</span><div><strong>Editor receives {money(project.sellerPaise ?? project.amountPaise)}</strong><small>{project.releasedAt ? `Test payout released · approved v${project.approvedVersion}` : 'After final upload + client approval'}</small></div></li></ol></section>;
}

function ProjectAction({ project, busy, mutate, open, openFiles }: { project: Project; busy: boolean; mutate: Mutation; open: (value: 'checkout' | 'approve' | 'revision') => void; openFiles: () => void }) {
  const editor = project.relationship === 'editor';
  const active = project.paymentMode === 'simulated';
  let text = 'This project is closed.';
  let actions: ReactNode = null;
  if (project.stage === 'offered') { text = editor ? 'Read the brief, then accept to start the project.' : 'Your editor is reviewing the brief. You can add footage now.'; actions = editor ? <><button className="button button-dark" disabled={busy} onClick={() => void mutate({ action: 'accept' })}>Accept brief</button><button className="text-button" disabled={busy} onClick={() => void mutate({ action: 'decline' })}>Decline</button></> : null; }
  if (project.stage === 'brief') { text = editor ? 'Brief accepted. Waiting for the client to complete test checkout.' : project.hasSource ? 'Your editor accepted. Complete test checkout to start editing.' : 'Add the source footage before completing test checkout.'; actions = !editor && active ? <button className="button button-dark" disabled={busy} onClick={() => project.hasSource ? open('checkout') : openFiles()}>{project.hasSource ? 'Pay into escrow' : 'Add source footage'}</button> : null; }
  if (['funded','revision'].includes(project.stage)) { text = editor ? 'Download footage, edit in your software, then upload the next version.' : 'Your editor is preparing the next cut. The test payment stays held.'; actions = editor ? <button className="button button-dark" disabled={busy} onClick={openFiles}><Upload size={16}/>Upload version {project.version + 1}</button> : null; }
  if (project.stage === 'review') { text = editor ? 'Your version is with the client. Feedback appears in Review.' : `Review version ${project.version}, then request changes or approve the final.`; actions = !editor && active ? <><button className="button button-outline" disabled={busy} onClick={() => open('revision')}>Request changes</button><button className="button button-dark" disabled={busy} onClick={() => open('approve')}><Check size={16}/>Approve v{project.version}</button></> : null; }
  if (project.stage === 'released') { text = editor ? 'Final approved. Your simulated payout has been released.' : `Version ${project.approvedVersion ?? project.version} is approved. Your clean final is ready.`; actions = !editor ? <a className="button button-dark" href={`/api/delivery/${project.id}?v=${project.approvedVersion ?? project.version}`}><Download size={16}/>Download final</a> : null; }
  return <section className="work-next"><p>{text}</p><div>{actions}</div></section>;
}

function ProjectFiles({ project, onDone, onBusyChange }: { project: Project; onDone: () => Promise<void>; onBusyChange: (busy: boolean) => void }) {
  const editor = project.relationship === 'editor';
  return <div className="work-file-sections"><section className="work-card"><h2>Source footage</h2><p className="quiet">Source files shared for this project.</p>{project.sourceFiles?.map(file => <div className="work-file-row" key={file.id}><FileVideo size={22}/><div><strong>{file.name}</strong><small>{file.mock ? 'Mock clip · For testing' : `${bytes(file.size)} · Saved in cloud storage`}</small></div><a className="button button-outline" href={`/api/delivery/${project.id}?source=1&file=${file.id}`} download={file.mock ? file.name : undefined}><Download size={15}/><span>Download</span></a></div>)}
    {!project.sourceFiles?.length && <p className="quiet">{project.hasSource && editor ? 'Source footage is saved. Downloads unlock after the client completes test checkout.' : 'No source files uploaded yet.'}</p>}
    {!editor && ['offered','brief','funded','revision'].includes(project.stage) && <UploadPanel projectId={project.id} source canUseMockSource={project.canUseMockSource} onDone={onDone} onBusyChange={onBusyChange}/>}
    </section><section className="work-card"><h2>Edited versions</h2>{!project.submissions?.length && <p className="quiet">The editor's uploaded versions will appear here.</p>}{project.submissions?.map(cut => <div className="work-file-row" key={cut.version}><FileVideo size={22}/><div><strong>Version {cut.version} · {cut.finalName}</strong><small>{bytes(cut.finalSize)}{cut.version === project.approvedVersion ? ' · Approved' : ''}</small></div>{editor || project.stage === 'released' && cut.version === (project.approvedVersion ?? project.version) ? <a className="button button-outline" href={`/api/delivery/${project.id}?v=${cut.version}`}><Download size={15}/>Final</a> : <span className="quiet"><LockKeyhole size={15}/>After approval</span>}</div>)}
    {editor && ['funded','revision'].includes(project.stage) && <><h3>Upload version {project.version + 1}</h3><UploadPanel key={project.version} projectId={project.id} source={false} onDone={onDone} onBusyChange={onBusyChange}/></>}
    </section></div>;
}

function ReviewRoom({ project, busy, mutate, openFiles }: { project: Project; busy: boolean; mutate: Mutation; openFiles: () => void }) {
  const [version, setVersion] = useState(project.version);
  const [seconds, setSeconds] = useState(0);
  const [text, setText] = useState('');
  const [playError, setPlayError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [onlyOpen, setOnlyOpen] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  useEffect(() => { setVersion(project.version); }, [project.version]);
  useEffect(() => { setSeconds(0); setText(''); setPlayError(false); }, [version]);
  const canComment = project.relationship === 'buyer' && project.stage === 'review' && version === project.version;
  const notes = (project.notes ?? []).filter(note => note.version === version && (!onlyOpen || !note.resolved));
  if (!project.version) return <div className="work-empty work-no-cut"><FileVideo size={32}/><h2>No cut submitted yet.</h2><p>{project.relationship === 'editor' ? 'Your source footage and upload station are in Files.' : 'The editor’s first uploaded cut will appear here.'}</p><button className="button button-outline" disabled={busy} onClick={openFiles}>Open files</button></div>;
  return <div className="work-review"><section className="work-player-area"><div className="work-player-heading"><label>Reviewing <select aria-label="Review version" value={version} disabled={busy} onChange={event => setVersion(Number(event.target.value))}>{project.submissions?.map(cut => <option key={cut.version} value={cut.version}>Version {cut.version}{cut.version === project.version ? ' · latest' : ''}</option>)}</select></label><span>Review export</span></div>
    <div className="work-player"><video key={`${version}-${retry}`} ref={video} src={`/api/delivery/${project.id}?preview=1&v=${version}&retry=${retry}`} controls playsInline preload="metadata" aria-label={`Project review video version ${version}`} onTimeUpdate={event => setSeconds(event.currentTarget.currentTime)} onError={() => setPlayError(true)}/></div>
    {playError && <div className="work-error" role="alert"><span>This video could not play. Retry its access link, or ask the editor for a browser-compatible H.264 MP4.</span><button onClick={() => { setPlayError(false); setRetry(value => value + 1); }}>Retry playback</button></div>}
    <p className="quiet">{version === project.approvedVersion ? 'Approved version. The clean final is available in Files.' : 'Clean final download unlocks after the client approves the latest version.'}</p>
  </section><aside className="work-feedback"><div className="work-feedback-heading"><h2>Feedback <span>v{version}</span></h2><label><input type="checkbox" checked={onlyOpen} onChange={event => setOnlyOpen(event.target.checked)}/>Open only</label></div>
    {canComment && <form className="work-comment-form" onSubmit={async event => { event.preventDefault(); if (await mutate({ action: 'add-note', version, seconds, text })) setText(''); }}><button type="button" className="work-timestamp" disabled={busy} onClick={() => { video.current?.pause(); setSeconds(video.current?.currentTime ?? 0); }}><Clock3 size={14}/>{timecode(seconds)}</button><label className="form-field"><span className="sr-only">Feedback at the current playback time</span><textarea rows={3} maxLength={1000} value={text} required onFocus={() => video.current?.pause()} onChange={event => setText(event.target.value)} placeholder="What needs changing at this moment?"/></label><button className="button button-dark" type="submit" disabled={busy || !text.trim()}>Add note</button></form>}
    {!notes.length && <p className="quiet">{onlyOpen ? 'No open notes on this version.' : 'Feedback for this version will appear here. Click a timestamp to jump to that moment.'}</p>}
    <ol className="work-notes">{notes.map(note => <li key={note.id} className={note.resolved ? 'resolved' : ''}><div><button className="work-timestamp" onClick={() => { if (video.current) { video.current.currentTime = note.seconds; video.current.pause(); } }}><Clock3 size={12}/>{timecode(note.seconds)}</button><span>{note.resolved ? 'Addressed' : 'Open'}</span></div><p>{note.text}</p><small>{note.author}</small>{project.relationship === 'editor' && version === project.version && ['review','revision'].includes(project.stage) && <button className="text-button" disabled={busy} onClick={() => void mutate({ action: 'resolve-note', noteId: note.id, resolved: !note.resolved })}>{note.resolved ? 'Reopen' : 'Mark addressed'}</button>}</li>)}</ol>
  </aside></div>;
}
