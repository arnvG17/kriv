'use client';

import { useEffect, useRef, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Bookmark, Check, ChevronDown, CircleHelp, Clapperboard, Compass, Download, Film, FolderClosed, ListFilter, LockKeyhole, MapPin, Play, Plus, RefreshCw, Search, ShieldCheck, Sparkles, Star, X } from 'lucide-react';
import { categories, editors as sampleEditors, rupees, type Editor } from '../lib/editors';
import { eventLabels, stageLabels, type Project, type ProjectAction } from '../lib/projects';
import { openCheckout, ProfileForm, UploadPanel } from './live-client';
import { ModeSwitch } from '../components/mode-switch';
import { applyDemoAction, DEMO_STORAGE_KEY, parseDemoProjects } from '../lib/demo/projects';
import { DemoProjectRoom } from '../components/demo/project-room';
import { createShowcase } from '../lib/demo/seed';
import type { DemoRole } from '../lib/demo/media-rules';

type View = 'explore' | 'projects' | 'saved';
type Popup = { kind: 'help' | 'editor-settings' | 'account' } | { kind: 'profile' | 'brief'; editor: Editor } | { kind: 'note'; action: 'revise' | 'dispute' };
type Workspace = { user: { id: string; name: string; email: string } | null; editors: Editor[]; profile: (Editor & { enabled: boolean }) | null };

const navigation = [
  { id: 'explore', title: 'Explore editors', icon: Compass },
  { id: 'projects', title: 'My projects', icon: FolderClosed },
  { id: 'saved', title: 'Saved', icon: Bookmark },
] as const;

const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

function Logo() {
  return <span className="logo"><span className="logo-mark" aria-hidden="true"><i /><i /><i /></span>kriv<span className="logo-period">.</span></span>;
}

function Avatar({ editor }: { editor: Editor }) {
  return <span className={`avatar ${editor.color}`} aria-hidden="true">{editor.initials}</span>;
}

function Portfolio({ editor }: { editor: Editor }) {
  return <div className={`portfolio-image still-${editor.cover}`} role="img" aria-label={editor.portfolioUrl ? `${editor.category} illustration` : `${editor.portfolio} portfolio still`} />;
}

function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog className="modal" ref={ref} aria-labelledby="modal-title" onCancel={event => { event.preventDefault(); close(); }} onClick={event => { if (event.target === event.currentTarget) close(); }}>
    <section className="modal-body">
      <div className="modal-heading"><h2 id="modal-title">{title}</h2><button className="icon-button" onClick={close} aria-label="Close dialog"><X size={20} /></button></div>
      {children}
    </section>
  </dialog>;
}

export function Marketplace({ live, initialRole = 'client' }: { live: boolean; initialRole?: DemoRole }) {
  const [role, setRole] = useState<DemoRole>(initialRole);
  const [view, setView] = useState<View>('projects');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string>('All editors');
  const [city, setCity] = useState('');
  const [language, setLanguage] = useState('');
  const [sort, setSort] = useState('featured');
  const [showFilters, setShowFilters] = useState(false);
  const [saved, setSaved] = useState<string[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const results = useRef<HTMLElement>(null);
  const initialized = useRef(false);
  const editors = live ? workspace?.editors ?? [] : sampleEditors;
  const cities = [...new Set(editors.map(editor => editor.city))].sort();
  const languages = [...new Set(editors.flatMap(editor => editor.languages))].sort();

  async function loadProjects() {
    if (!live) {
      try { setProjects(parseDemoProjects(localStorage.getItem(DEMO_STORAGE_KEY))); }
      catch { /* Private browsing may disable storage; the current page still works. */ }
      setReady(true);
      return;
    }
    const response = await fetch('/api/projects', { cache: 'no-store' });
    if (!response.ok) throw new Error('Projects could not load. Please refresh to try again.');
    const data: { projects: Project[] } = await response.json();
    setProjects(data.projects);
    setReady(true);
  }

  async function loadWorkspace() {
    const response = await fetch('/api/workspace', { cache: 'no-store' });
    if (!response.ok) throw new Error('The marketplace could not load. Refresh to try again.');
    setWorkspace(await response.json());
  }

  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    try {
      const previous = JSON.parse(localStorage.getItem(live ? 'kriv.live.saved' : 'kriv.demo.saved') ?? '[]');
      if (Array.isArray(previous)) setSaved(previous.filter((id): id is string => typeof id === 'string'));
    } catch { /* Saved editors are optional browser preferences. */ }
    loadProjects().catch((reason: Error) => setError(reason.message));
    if (live) void loadWorkspace().catch((reason: Error) => setError(reason.message));
    if (new URLSearchParams(window.location.search).get('sign_in') === 'failed') setError('Google sign-in did not complete. Please try again.');
  }, []);

  const selected = view === 'projects' ? projects.find(project => project.id === selectedId) : undefined;
  const processing = selected?.stage === 'releasing' || selected?.stage === 'refunding';
  useEffect(() => {
    if (!live || !processing) return;
    const timer = window.setInterval(() => void loadProjects().catch(() => {}), 7000);
    return () => window.clearInterval(timer);
  }, [live, processing]);
  const visible = editors.filter(editor => {
    if (view === 'saved') return saved.includes(editor.id);
    const terms = [editor.name, editor.city, editor.category, ...editor.languages, editor.about].join(' ').toLowerCase();
    return (category === 'All editors' || editor.category === category) && (!city || editor.city === city) &&
      (!language || editor.languages.some(item => item === language)) && query.trim().toLowerCase().split(/\s+/).every(word => terms.includes(word));
  });
  if (view === 'explore' && sort === 'price') visible.sort((a, b) => a.rate - b.rate);
  if (view === 'explore' && sort === 'rating') visible.sort((a, b) => Number(b.rating ?? 0) - Number(a.rating ?? 0));

  function navigate(destination: View) {
    setView(destination);
    setSelectedId(null);
    setError('');
    window.scrollTo({ top: 0 });
  }

  function toggleSave(id: string) {
    setSaved(previous => {
      const next = previous.includes(id) ? previous.filter(item => item !== id) : [...previous, id];
      try { localStorage.setItem(live ? 'kriv.live.saved' : 'kriv.demo.saved', JSON.stringify(next)); } catch { /* Storage may be disabled. */ }
      return next;
    });
  }

  function updateDemoProject(project: Project) {
    setProjects(previous => {
      const next = [project, ...previous.filter(item => item.id !== project.id)].slice(0, 50);
      try { localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(next)); }
      catch { setError('Changes work for this visit, but the browser could not save the project.'); }
      return next;
    });
  }

  async function openShowcase() {
    if (busy) return;
    setBusy(true); setError('');
    try { const project = await createShowcase(); updateDemoProject(project); setView('projects'); setSelectedId(project.id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load sample media.'); }
    finally { setBusy(false); }
  }

  async function send(body: Record<string, unknown>) {
    if (busy || !ready) return;
    setBusy(true);
    setError('');
    try {
      if (!live) {
        const project = applyDemoAction(projects, body);
        const next = [project, ...projects.filter(item => item.id !== project.id)].slice(0, 50);
        setProjects(next);
        try { localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(next)); }
        catch { setError('Demo works for this visit, but your browser could not save it.'); }
        if (body.action === 'create') { navigate('projects'); setSelectedId(project.id); }
        setPopup(null);
        return;
      }
      const response = await fetch('/api/projects', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) await loadProjects();
        throw new Error(data.error ?? 'The project could not be updated.');
      }
      const project: Project = data.project;
      setProjects(previous => [project, ...previous.filter(item => item.id !== project.id)]);
      if (body.action === 'create') {
        navigate('projects');
        setSelectedId(project.id);
      }
      setPopup(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'The project could not be updated.');
    } finally {
      setBusy(false);
    }
  }

  function act(action: ProjectAction, note?: string) {
    if (selected) void send({ action, id: selected.id, version: selected.version, note });
  }

  function create(event: FormEvent<HTMLFormElement>, editor: Editor) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void send({ action: 'create', editorId: editor.id, title: form.get('title'), brief: form.get('brief'), sourceUrl: form.get('sourceUrl') ?? undefined });
  }

  async function pay() {
    if (!selected || busy) return;
    setBusy(true);
    setError('');
    try { await openCheckout(selected.id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not verify payment.'); }
    finally { await loadProjects().catch(() => {}); setBusy(false); }
  }

  const statusError = error && <p className="error" role="alert">{error}</p>;
  return <>
    <header className="site-header">
      <div className="header-inner">
        <button className="brand-button" aria-label="Kriv home" onClick={() => navigate('explore')}><Logo /></button>
        <nav aria-label="Main navigation">
          {navigation.filter(item => role !== 'editor' || item.id === 'projects').map(({ id, title, icon: Icon }) => <button key={id} className={`nav-link ${view === id ? 'active' : ''}`} aria-current={view === id ? 'page' : undefined} onClick={() => navigate(id)}><Icon size={17} /> <span>{id === 'projects' ? `${role === 'editor' ? 'Editor' : 'Client'} dashboard` : title}</span></button>)}
        </nav>
        <div className="header-actions">{live ? workspace?.user
          ? <button className="button button-lime account-button" onClick={() => setPopup({ kind: 'account' })}>{workspace.user.name.split(' ')[0]}</button>
          : <a className="button button-lime account-button" href="/login">Sign in</a>
          : <a className="button button-lime" href="/demo">Switch role</a>}<button className="icon-button help-button" aria-label="How Kriv works" onClick={() => setPopup({ kind: 'help' })}><CircleHelp size={21} /></button></div>
      </div>
    </header>

    {!live && <div className="workspace-strip"><div><span>Demo sandbox · sample files, no real money</span><ModeSwitch mode="demo" /></div></div>}

    <main className="main-shell">
      {view === 'explore' && statusError}
      {view === 'explore' && <>
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="eyebrow"><MapPin size={16} /> Independent editors across India</p>
            <h1 id="hero-title">Find your next<br /> <em>video editor.</em></h1>
            <p className="hero-description">Find local talent, review the cut, and get the final file in one place.</p>
            <div className="hero-actions"><button className="button button-dark" onClick={() => results.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}><Compass size={17} /> Explore editors</button><button className="button button-glass" onClick={() => setPopup({ kind: 'help' })}><Play size={15} /> How it works</button></div>
          </div>
          <span className="hero-spark" aria-hidden="true"><Sparkles size={39} /></span>
          <div className="hero-trust"><ShieldCheck size={19} /><span>Payment releases after approval</span></div>
        </section>

        <section className="discovery" ref={results} aria-labelledby="discovery-title">
          <div className="section-heading"><div><h2 id="discovery-title">Explore editors</h2><p>Find the right style, city, and language for your brief.</p></div>
            <label className="sort-field"><span>Sort by</span><select value={sort} onChange={event => setSort(event.target.value)} aria-label="Sort editors"><option value="featured">Featured</option><option value="price">Lowest price</option>{!live && <option value="rating">Top rated</option>}</select><ChevronDown size={14} /></label>
          </div>
          <div className="search-row">
            <div className="search-field"><Search size={20} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search by name, skill, or language" aria-label="Search editors" />{query && <button className="icon-button" onClick={() => setQuery('')} aria-label="Clear search"><X size={17} /></button>}</div>
            <label className="city-field"><MapPin size={18} /><select value={city} onChange={event => setCity(event.target.value)} aria-label="Filter by city"><option value="">All cities</option>{cities.map(item => <option key={item}>{item}</option>)}</select><ChevronDown size={15} /></label>
            <button className={`button button-outline filters-button ${showFilters ? 'selected-filter' : ''}`} aria-expanded={showFilters} aria-controls="extra-filters" onClick={() => setShowFilters(!showFilters)}><ListFilter size={18} /> Filters{language && <span className="filter-count">1</span>}</button>
          </div>
          {showFilters && <div className="filter-panel" id="extra-filters"><label className="form-field">Language<select value={language} onChange={event => setLanguage(event.target.value)}><option value="">All languages</option>{languages.map(item => <option key={item}>{item}</option>)}</select></label><button className="button button-outline" onClick={() => { setLanguage(''); setCity(''); setCategory('All editors'); setQuery(''); }}>Clear filters</button></div>}
          <div className="category-row" aria-label="Editing categories">{categories.map(item => <button key={item} className={`chip ${item === category ? 'selected' : ''}`} aria-pressed={item === category} onClick={() => setCategory(item)}>{item}</button>)}</div>
          <div className="results-line" role="status">{visible.length} {visible.length === 1 ? 'editor' : 'editors'}</div>
          {visible.length ? <EditorGrid items={visible} saved={saved} onSave={toggleSave} onOpen={editor => setPopup({ kind: 'profile', editor })} /> : <div className="empty-state"><Search size={26} /><h3>{live && !workspace ? 'Loading the directory' : live && !editors.length ? 'No editors are listed yet' : 'No editors match your search'}</h3>{editors.length > 0 && <button className="button button-dark" onClick={() => { setQuery(''); setCity(''); setLanguage(''); setCategory('All editors'); }}>Clear filters</button>}</div>}
        </section>
      </>}

      {view === 'saved' && <section className="inner-page"><div className="section-heading"><div><h1>Saved editors</h1><p>Keep a shortlist for your next brief.</p></div></div>
        {visible.length ? <EditorGrid items={visible} saved={saved} onSave={toggleSave} onOpen={editor => setPopup({ kind: 'profile', editor })} /> : <div className="empty-state"><Bookmark size={26} /><h3>No saved editors yet</h3><button className="button button-dark" onClick={() => navigate('explore')}>Explore editors</button></div>}
      </section>}

      {view === 'projects' && <section className="inner-page">
        {selected ? !live ? <>{statusError}<DemoProjectRoom key={selected.id} project={selected} role={role} setRole={setRole} onUpdate={updateDemoProject} back={() => { setSelectedId(null); setError(''); }} /></> : <ProjectRoom project={selected} live={live} busy={busy} pay={pay} refresh={loadProjects} selectProjects={() => { setSelectedId(null); setError(''); }} act={act} askNote={action => { setError(''); setPopup({ kind: 'note', action }); }} error={!popup ? statusError : null} /> : <>
          <div className="section-heading"><div><h1>{role === 'editor' ? 'Your studio. Your next cut.' : 'Your vision, in motion.'}</h1><p>{role === 'editor' ? 'Incoming briefs, active deliveries and client corrections.' : 'Your briefs, protected previews and final deliveries.'}</p></div>{role === 'client' && <button className="button button-dark" onClick={() => navigate('explore')}><Plus size={18} /> New project</button>}</div>
          {!live && <section className="dashboard-showcase"><div><span className="eyebrow">TRY THE WHOLE HANDOFF</span><h2>Meet your review room.</h2><p>A real stored video, a baked-in watermark, timestamped corrections and a locked clean final. Ready to try from either side.</p></div><button className="button button-dark" disabled={busy || !ready} onClick={() => void openShowcase()}><Play size={17}/>{busy ? 'Preparing local media…' : 'Open media review demo'}</button></section>}
          {live && role === 'editor' && workspace?.user && <button className="button button-outline" onClick={() => setPopup({ kind: 'editor-settings' })}>Manage editor profile</button>}
          {statusError}
          {projects.length ? <div className="project-list">{projects.filter(project => !live || (role === 'editor' ? project.relationship === 'editor' : project.relationship !== 'editor')).map(project => {
            const editor = editors.find(item => item.id === project.editorId);
            return <button key={project.id} className="project-row" onClick={() => setSelectedId(project.id)}><span className="project-row-icon"><Film size={23} /></span><span className="project-row-name"><strong>{project.title}</strong><span>{project.relationship === 'editor' ? 'Editing job' : project.editorName ?? editor?.name} · {rupees.format(project.amountPaise / 100)}</span></span><span className={`project-status status-${project.stage}`}>{stageLabels[project.stage]}</span></button>;
          })}</div> : <div className="empty-state"><Clapperboard size={28} /><h3>{live && !workspace?.user ? 'Sign in to view projects' : ready ? 'No projects yet' : 'Loading your projects'}</h3>{live && !workspace?.user ? <a className="button button-dark" href="/api/auth/login">Sign in with Google</a> : <button className="button button-dark" onClick={() => navigate('explore')}>Find an editor</button>}</div>}
        </>}
      </section>}

      {popup?.kind === 'help' && <Modal title="How Kriv works" close={() => setPopup(null)}>
        <ol className="how-list"><li><strong>Find an editor</strong><span>Browse portfolios and send a brief to an editor who fits your project.</span></li><li><strong>Fund the job</strong><span>{live ? 'Pay after the editor accepts your brief. The payment provider holds settlement until release.' : 'Try the payment hold without spending money.'}</span></li><li><strong>Review and release</strong><span>Review a watermarked cut, request a revision, or approve it to unlock the clean video.</span></li></ol>
        <button className="button button-dark" onClick={() => { setPopup(null); navigate('explore'); }}>Find an editor</button>
      </Modal>}

      {popup?.kind === 'profile' && <Modal title={popup.editor.name} close={() => setPopup(null)}>
        <div className="profile-cover"><Portfolio editor={popup.editor} /></div><p className="profile-meta"><MapPin size={16} /> {popup.editor.city} · {popup.editor.languages.join(', ')}</p>
        <p>{popup.editor.about}</p>{popup.editor.portfolioUrl && <a className="text-button" href={popup.editor.portfolioUrl} target="_blank" rel="noopener noreferrer">Open portfolio</a>}<div className="modal-footer"><span>From <strong>{rupees.format(popup.editor.rate)}</strong></span>{live && !workspace?.user ? <a className="button button-dark" href="/api/auth/login">Sign in to hire</a> : workspace?.user?.id !== popup.editor.id && <button className="button button-dark" onClick={() => { setError(''); setPopup({ kind: 'brief', editor: popup.editor }); }}>Start a project</button>}</div>
      </Modal>}

      {popup?.kind === 'brief' && <Modal title="Start a project" close={() => { if (!busy) setPopup(null); }}>
        <p className="profile-meta"><Avatar editor={popup.editor} /> {popup.editor.name} · {rupees.format(popup.editor.rate)}{!live && ' demo price'}</p>
        <form className="form-stack" onSubmit={event => create(event, popup.editor)}>
          <label className="form-field">Project title<input name="title" placeholder="e.g. Three reels for a café launch" maxLength={80} required /></label>
          <label className="form-field">What should the editor deliver?<textarea name="brief" placeholder="Include the format, preferred style, and deadline." maxLength={1000} rows={4} required /></label>
          {live && <label className="form-field">Footage link, optional<input name="sourceUrl" type="url" placeholder="https://" /></label>}
          {statusError}<button className="button button-dark" disabled={busy || !ready} type="submit">{busy ? 'Creating project…' : live ? 'Send brief to editor' : 'Create demo project'}</button>
        </form>
      </Modal>}

      {popup?.kind === 'note' && <Modal title={popup.action === 'revise' ? 'Request a revision' : 'Open a dispute'} close={() => { if (!busy) setPopup(null); }}>
        <form className="form-stack" onSubmit={event => { event.preventDefault(); act(popup.action, String(new FormData(event.currentTarget).get('note'))); }}>
          <label className="form-field">{popup.action === 'revise' ? 'What needs to change?' : 'What went wrong?'}<textarea name="note" maxLength={1000} rows={4} required /></label>
          {statusError}<button className="button button-dark" disabled={busy} type="submit">{busy ? 'Sending…' : 'Submit'}</button>
        </form>
      </Modal>}
      {popup?.kind === 'account' && workspace?.user && <Modal title={workspace.user.name} close={() => setPopup(null)}>
        <p className="quiet">{workspace.user.email}</p>
        <div className="room-actions"><a className="button button-outline" href="/app?role=client">Client dashboard</a><a className="button button-outline" href="/app?role=editor">Editor dashboard</a></div>
        <button className="button button-dark" onClick={() => setPopup({ kind: 'editor-settings' })}>{workspace.profile ? 'Edit editor profile' : 'Become an editor'}</button>
        <form action="/api/auth/logout" method="post"><button className="button button-outline" type="submit">Sign out</button></form>
      </Modal>}
      {popup?.kind === 'editor-settings' && <Modal title="Editor profile" close={() => setPopup(null)}>
        <ProfileForm profile={workspace?.profile ?? null} onSave={async () => { await loadWorkspace(); setPopup({ kind: 'account' }); }} />
      </Modal>}
    </main>
    <footer className="site-footer"><Logo /><span>{live ? 'Independent video editors across India' : 'Demo profiles, media and payments'}</span><button className="text-button" onClick={() => setPopup({ kind: 'help' })}>How it works</button></footer>
  </>;
}

function EditorGrid({ items, saved, onSave, onOpen }: { items: Editor[]; saved: string[]; onSave: (id: string) => void; onOpen: (editor: Editor) => void }) {
  return <div className="editor-grid">{items.map(editor => <article className="editor-card" key={editor.id}>
    <div className="card-media">
      <button className="portfolio-button" onClick={() => onOpen(editor)} aria-label={`View ${editor.name}'s portfolio`}><Portfolio editor={editor} /><span className="portfolio-title"><Film size={15} /> {editor.portfolio}</span></button>
      <button className={`save-button ${saved.includes(editor.id) ? 'bookmarked' : ''}`} onClick={() => onSave(editor.id)} aria-pressed={saved.includes(editor.id)} aria-label={`${saved.includes(editor.id) ? 'Remove' : 'Save'} ${editor.name}`}><Bookmark size={19} /></button>
    </div>
    <div className="card-details"><div className="identity"><Avatar editor={editor} /><div><h3><button onClick={() => onOpen(editor)}>{editor.name}</button></h3><span><MapPin size={13} /> {editor.city}</span></div>{editor.rating && <span className="rating" aria-label={`${editor.rating} stars, ${editor.reviews} sample reviews`}><Star size={15} /> {editor.rating} <small>({editor.reviews})</small></span>}</div>
      <div className="editor-tags"><span>{editor.category}</span><span>{editor.languages[0]}</span></div><div className="card-bottom"><span>From <strong>{rupees.format(editor.rate)}</strong></span><button className="text-button" onClick={() => onOpen(editor)}>View profile</button></div>
    </div>
  </article>)}</div>;
}

function ProjectRoom({ project, live, busy, pay, refresh, selectProjects, act, askNote, error }: { project: Project; live: boolean; busy: boolean;
  pay: () => Promise<void>; refresh: () => Promise<void>; selectProjects: () => void; act: (action: ProjectAction) => void;
  askNote: (action: 'revise' | 'dispute') => void; error: ReactNode }) {
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState('');
  const editor = project.editorName ?? sampleEditors.find(item => item.id === project.editorId)?.name;
  const asEditor = project.relationship === 'editor';
  const canDispute = ['funded', 'review', 'revision'].includes(project.stage);
  const delivery = live ? `/api/delivery/${project.id}` : '/demo-media/final.mp4';
  const preview = live ? `${delivery}?preview=1&v=${project.version}` : '/demo-media/preview.mp4';
  const hasPayment = !['brief', 'offered', 'declined'].includes(project.stage);
  const paymentLabels: Record<NonNullable<Project['settlement']>, string> = { held: 'Held', pending: 'Settlement pending', releasing: 'Release requested', settled: 'Settled',
    refunding: 'Refund pending', refunded: 'Refunded', attention: 'Needs payment review' };
  const paymentLabel = live ? project.settlement ? paymentLabels[project.settlement] : 'Awaiting funding' :
    project.stage === 'released' ? 'Demo released' : project.stage === 'refunded' ? 'Demo refunded' : hasPayment ? 'Demo held' : 'Awaiting funding';
  const canDownload = !asEditor && project.stage === 'released' && (!live || ['pending', 'settled'].includes(project.settlement ?? ''));
  return <>
    <button className="text-button back-link" onClick={selectProjects}><FolderClosed size={17} /> My projects</button>
    <div className="section-heading"><div><h1>{project.title}</h1><p>{asEditor ? 'Editing job' : 'Project room'}{editor && ` · ${editor}`}</p></div><span className={`project-status status-${project.stage}`}>{stageLabels[project.stage]}</span></div>
    {error}
    {refreshError && <p className="error" role="alert">{refreshError}</p>}
    <div className="room-layout"><div className="room-main">
      <section className="panel"><h2>Project brief</h2><p className="brief-text">{project.brief}</p>
        {project.sourceUrl && <a className="text-button" href={project.sourceUrl} target="_blank" rel="noopener noreferrer">Open source footage link</a>}
        {project.hasSource && <a className="button button-outline" href={`${delivery}?source=1`}><Download size={17} /> Download source footage</a>}
        {live && !asEditor && ['offered', 'brief'].includes(project.stage) && <UploadPanel key={`${project.id}-source`} projectId={project.id} source onDone={refresh} />}
      </section>
      <section className="panel"><div className="room-panel-heading"><h2>Delivery</h2>{project.version > 0 && <span className="chip">Version {project.version}</span>}</div>
        {project.version > 0 ? <video key={`${project.id}-${project.version}`} className="review-video" src={preview} controls controlsList="nodownload" playsInline preload="metadata" aria-label="Watermarked preview" /> : <div className="locked-media"><LockKeyhole size={27} /><span>The watermarked preview appears here when a cut is submitted.</span></div>}
        {project.stage === 'review' && !asEditor && <div className="room-actions"><button className="button button-dark" disabled={busy || (live && project.settlement !== 'held')} onClick={() => act('approve')}><Check size={18} /> Approve and release</button><button className="button button-outline" disabled={busy} onClick={() => askNote('revise')}>Request revision</button></div>}
        {['funded', 'revision'].includes(project.stage) && (live ? asEditor && project.settlement === 'held' &&
          <UploadPanel key={`${project.id}-${project.version}-cut`} projectId={project.id} source={false} onDone={refresh} /> :
          <div className="room-actions"><button className="button button-dark" disabled={busy} onClick={() => act('submit')}><Film size={18} /> {project.stage === 'revision' ? 'Submit revised demo cut' : 'Submit demo cut'}</button><span className="quiet">Simulates the editor’s submission.</span></div>)}
        {canDownload && <div className="room-actions"><a className="button button-dark" href={delivery} download><Download size={18} /> Download clean final</a></div>}
      </section>
      <section className="panel"><h2>Activity</h2><ol className="activity">{[...project.events].reverse().map((event, index) => <li key={`${event.at}-${index}`}><div><strong>{eventLabels[event.action]}</strong><time dateTime={event.at}>{dateFormat.format(new Date(event.at))}</time></div>{event.note && <p>{event.note}</p>}</li>)}</ol></section>
    </div><aside className="panel payment-panel"><span className="panel-icon"><ShieldCheck size={22} /></span><h2>Project payment</h2><strong className="payment-total">{rupees.format(project.amountPaise / 100)}</strong><p>{live ? 'Handled by Razorpay.' : 'This is a demo. No money moves.'}</p>
      <div className="payment-details">{live && project.sellerPaise !== undefined && <><span>Editor’s share</span><strong>{rupees.format(project.sellerPaise / 100)}</strong></>}<span>Payment</span><strong>{paymentLabel}</strong><span>Clean final</span><strong>{project.stage === 'released' && project.settlement !== 'attention' ? 'Unlocked' : 'Locked'}</strong></div>
      {live && project.holdUntil && ['funded', 'review', 'revision', 'disputed'].includes(project.stage) && <p>Resolve the job before {dateFormat.format(new Date(project.holdUntil))}.</p>}
      {project.stage === 'offered' && asEditor && <div className="room-actions"><button className="button button-dark" disabled={busy} onClick={() => act('accept')}>Accept brief</button><button className="button button-outline" disabled={busy} onClick={() => act('decline')}>Decline</button></div>}
      {project.stage === 'brief' && !asEditor && <button className="button button-dark" disabled={busy || project.settlement === 'attention'} onClick={() => { if (live) void pay(); else act('fund'); }}><LockKeyhole size={17} /> {live ? 'Secure payment' : 'Fund demo project'}</button>}
      {canDispute && <button className="button button-outline" disabled={busy} onClick={() => askNote('dispute')}>Open a dispute</button>}
      {!live && project.stage === 'disputed' && <button className="button button-outline" disabled={busy} onClick={() => act('refund')}>Simulate refund</button>}
      {live && <button className="text-button refresh-button" disabled={refreshing} onClick={async () => { setRefreshing(true); setRefreshError(''); try { await refresh(); } catch { setRefreshError('Could not refresh this project.'); } finally { setRefreshing(false); } }}><RefreshCw size={15} /> Refresh project</button>}
    </aside></div>
  </>;
}
