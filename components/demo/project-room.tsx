'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Download, FileVideo, FolderClosed, LockKeyhole, Upload } from 'lucide-react';
import { editors, rupees } from '../../lib/editors';
import { eventLabels, stageLabels, type Project, type ProjectAction } from '../../lib/projects';
import { applyDemoAction } from '../../lib/demo/projects';
import { attachDemoSource, canReadDemoAsset, latestSubmission, publishDemoDelivery, type DemoAsset, type DemoRole, type MediaKind } from '../../lib/demo/media-rules';
import { depositDemoFile, readDemoFile, sampleDemoFile } from '../../lib/demo/media-storage';
import { generateProtectedPreview } from '../../lib/demo/preview';
import { ReviewHub, timecode } from './review-hub';

const sizeLabel = (size: number) => size < 1024 ** 2 ? `${Math.ceil(size / 1024)} KB` : `${(size / 1024 ** 2).toFixed(1)} MB`;
const dates = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

/** Reads a local blob only after the selected role is allowed to see it. */
function MediaFile({ asset, allowed, label, locked, watch = false }: {
  asset: DemoAsset; allowed: boolean; label: string; locked: string; watch?: boolean;
}) {
  const [loaded, setLoaded] = useState<{ id: string; url?: string; error?: string }>();
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    let url: string | undefined;
    readDemoFile(asset).then(blob => {
      if (!active) return;
      url = URL.createObjectURL(blob);
      setLoaded({ id: asset.id, url });
    }).catch(error => { if (active) setLoaded({ id: asset.id, error: error.message }); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); setLoaded(undefined); };
  }, [asset.id, allowed]);
  const current = allowed && loaded?.id === asset.id ? loaded : undefined;
  return <div className={`demo-file ${allowed ? '' : 'demo-file-locked'}`}>
    <div className="demo-file-heading"><FileVideo size={20} /><div><strong>{label}</strong><span>{asset.name} · {sizeLabel(asset.size)}{asset.sample ? ' · sample' : ''}</span></div>
      {allowed ? <Check size={18} /> : <LockKeyhole size={18} />}</div>
    {!allowed ? <p className="quiet">{locked}</p> : <>
      {current?.error && <p className="error" role="alert">{current.error}</p>}
      {!current && <p className="quiet">Opening stored file…</p>}
      {current?.url && watch && asset.type === 'video/mp4' && <video className="review-video" src={current.url} controls controlsList="nodownload" playsInline preload="metadata" aria-label={label}
        onError={() => setLoaded({ id: asset.id, error: 'This MP4 could not play in your browser. Export an H.264 MP4 and try again.' })} />}
      {current?.url && asset.kind !== 'preview' && <a className="button button-outline" href={current.url} download={asset.name}><Download size={16} />Download {asset.kind === 'source' ? 'source footage' : 'clean final'}</a>}
    </>}
  </div>;
}

function FileInput({ kind, asset, busy, upload }: { kind: MediaKind; asset?: DemoAsset; busy: boolean; upload: (file: File, kind: MediaKind) => void }) {
  const label = kind === 'source' ? 'Source footage' : kind === 'preview' ? 'Watermarked preview' : 'Clean final';
  return <label className="demo-upload-slot"><span><Upload size={17} />{label}</span>
    <small>{asset ? `${asset.name} · ${sizeLabel(asset.size)} · deposited` : 'MP4, WebM, JPEG, PNG · up to 100 MB · video preview generation up to 60 sec'}</small>
    <input type="file" aria-label={label} accept={kind === 'source' ? '.mp4,.webm,.jpg,.jpeg,.png,.zip' : '.mp4,.webm,.jpg,.jpeg,.png'} disabled={busy} onChange={event => {
      const file = event.target.files?.[0];
      if (file) upload(file, kind);
      event.target.value = '';
    }} />
  </label>;
}

export function DemoProjectRoom({ project, onUpdate, back, role, setRole }: { project: Project; onUpdate: (project: Project) => void; back: () => void; role: DemoRole; setRole: (role: DemoRole) => void }) {
  const [preview, setPreview] = useState<DemoAsset>();
  const [final, setFinal] = useState<DemoAsset>();
  const [watermarked, setWatermarked] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [version, setVersion] = useState(project.version);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const encoder = useRef<AbortController | null>(null);
  useEffect(() => () => encoder.current?.abort(), []);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const editor = editors.find(item => item.id === project.editorId)!;
  const source = project.demoMedia?.source;
  const cuts = project.demoMedia?.submissions ?? [];
  const cut = cuts.find(item => item.version === version);
  const canUploadSource = role === 'client' && ['offered', 'brief'].includes(project.stage);
  const canSubmit = role === 'editor' && ['funded', 'revision'].includes(project.stage);
  const canDispute = ['funded', 'review', 'revision'].includes(project.stage);
  const latest = latestSubmission(project);
  const revisionNotes = (project.demoMedia?.notes ?? []).filter(note => note.version === project.version && !note.resolved);

  useEffect(() => { setVersion(project.version); }, [project.version]);

  async function perform(task: () => Promise<void> | void) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true); setError(''); setStatus('');
    try { await task(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'The file operation failed. Please retry.'); }
    finally { busyRef.current = false; setBusy(false); setStatus(''); }
  }

  function action(action: ProjectAction) {
    void perform(async () => {
      if (action === 'approve') {
        if (!latest) throw new Error('Deposit both delivery files first.');
        await Promise.all([readDemoFile(latest.preview), readDemoFile(latest.final)]);
      }
      if (action === 'fund' && source) await readDemoFile(source);
      const note = action === 'revise' ? [feedback, ...revisionNotes.map(item => `[${timecode(item.seconds)}] ${item.text}`)].filter(Boolean).join('\n').slice(0, 1000) : feedback;
      onUpdate(applyDemoAction([project], { action, id: project.id, version: project.version, note }, role));
      setFeedback('');
    });
  }

  async function deposit(file: File, kind: MediaKind, sample = false) {
    const asset = await depositDemoFile(file, kind, sample, setStatus);
    if (kind === 'source') onUpdate(attachDemoSource(project, role, asset));
    else if (kind === 'preview') { setPreview(asset); setWatermarked(sample); }
    else {
      setFinal(undefined); setPreview(undefined); setWatermarked(false);
      if (sample) { setFinal(asset); return; }
      encoder.current = new AbortController();
      setStatus('Creating a reduced-resolution, watermarked preview…');
      const protectedFile = await generateProtectedPreview(file, `${project.id.slice(-8)} / V${project.version + 1}`, setStatus, encoder.current.signal);
      const protectedAsset = await depositDemoFile(protectedFile, 'preview', false, setStatus);
      setFinal(asset); setPreview(protectedAsset); setWatermarked(true);
    }
  }

  const nextStep = project.stage === 'offered' ? role === 'client' ? 'Deposit your footage, then switch to Editor to accept the brief.' : 'Accept the brief. Source footage opens after the client funds the job.'
    : project.stage === 'brief' ? role === 'client' ? 'Deposit footage and fund the demo job to give the editor access.' : 'Waiting for the client to fund this job. Switch to Client to continue.'
    : ['funded', 'revision'].includes(project.stage) ? role === 'editor' ? 'Download the source, edit in your own software, then deposit both exports below.' : 'The editor is preparing a cut. Switch to Editor to try the delivery step.'
    : project.stage === 'review' ? role === 'client' ? 'Watch the latest review copy, request changes, or approve delivery.' : 'Both files are deposited. Switch to Client for feedback and approval.'
    : project.stage === 'released' ? 'Delivery complete. The client can now download the approved clean final.'
    : project.stage === 'disputed' ? 'Delivery is paused. Support would review the evidence before resolving payment.'
    : 'This project is closed. Its clean final will not be released.';

  if (!project.demoMedia) return <section className="panel"><h1>Earlier demo project</h1><p className="brief-text">This project was created before file deposits were available. Create a new demo project to try both sides of the media handoff. Your earlier project record is preserved.</p><button className="button button-dark" onClick={back}>Back to my projects</button></section>;

  return <>
    <button className="text-button back-link" disabled={busy} onClick={back}><FolderClosed size={17} />{role === 'editor' ? 'Editor dashboard' : 'Client dashboard'}</button>
    <div className="section-heading"><div><h1>{project.title}</h1><p>Client + {editor.name} · Media handoff demo</p></div><span className={`project-status status-${project.stage}`}>{stageLabels[project.stage]}</span></div>
    <section className="demo-role-bar" aria-label="Demo perspective">
      <div><span className="eyebrow">You are viewing as</span><div className="demo-role-switch">
        <button disabled={busy} aria-pressed={role === 'client'} onClick={() => { setRole('client'); setError(''); }}>Client</button>
        <button disabled={busy} aria-pressed={role === 'editor'} onClick={() => { setRole('editor'); setError(''); }}>Editor · {editor.name}</button>
      </div></div><p>Source files and submitted versions stay in this browser after refresh. Role access and money are simulated; no files go to the real platform.</p>
    </section>
    <p className="demo-next-step" role="status">{nextStep}</p>
    {error && <p className="error" role="alert">{error}</p>}
    {status && <p className="demo-transfer-status" role="status">{status}</p>}
    <div className="room-layout"><div className="room-main">
      <section className="panel"><h2>01 / Brief & source footage</h2><p className="brief-text">{project.brief}</p>
        {source ? <MediaFile asset={source} allowed={canReadDemoAsset(project, role, source)} label="Source footage" locked="The editor can download this after the client funds the job." />
          : <p className="quiet">The client has not deposited footage yet.</p>}
        {canUploadSource && <div className="demo-upload-stack"><FileInput kind="source" asset={source} busy={busy} upload={(file, kind) => void perform(() => deposit(file, kind))} />
          <button className="button button-outline" disabled={busy} onClick={() => void perform(async () => deposit(await sampleDemoFile('source'), 'source', true))}>Use sample footage</button></div>}
        {role === 'editor' && project.stage === 'offered' && <div className="room-actions"><button className="button button-dark" disabled={busy} onClick={() => action('accept')}>Accept brief</button><button className="button button-outline" disabled={busy} onClick={() => action('decline')}>Decline brief</button></div>}
      </section>

      <section className="panel"><h2>02 / Editor delivery</h2>
        {canSubmit && <div className="demo-upload-stack">
          <p className="quiet">Upload your clean export for version {project.version + 1}. Kriv creates a separate preview with a baked-in watermark, max 640 pixels on the long edge. Video processing runs in real time; keep this tab visible.</p>
          <FileInput kind="final" asset={final} busy={busy} upload={(file, kind) => void perform(() => deposit(file, kind))} />
          {preview && <div className="demo-next-step"><Check size={16}/> Protected preview ready: {preview.name}. The clean original is stored separately.</div>}
          <div className="room-actions"><button className="button button-outline" disabled={busy} onClick={() => void perform(async () => {
            await deposit(await sampleDemoFile('preview'), 'preview', true);
            await deposit(await sampleDemoFile('final'), 'final', true);
          })}>Use sample exports</button>
          <button className="button button-dark" disabled={busy || !preview || !final || !watermarked} onClick={() => void perform(async () => {
            if (!preview || !final) throw new Error('Deposit both exports first.');
            await Promise.all([readDemoFile(preview), readDemoFile(final)]);
            onUpdate(publishDemoDelivery(project, role, preview, final, watermarked));
            setPreview(undefined); setFinal(undefined); setWatermarked(false);
          })}>Submit version {project.version + 1} for review</button></div>
          <p className="quiet">Sample exports use a pre-rendered protected clip. Custom images become compressed JPEG previews; custom video previews preserve audio through the browser encoder.</p>
        </div>}
        {!latest && !canSubmit && <div className="locked-media"><LockKeyhole size={24} /><span>No delivery submitted. Both exports must be deposited before review.</span></div>}
        {cuts.length > 0 && <div className="demo-upload-stack">
          <label className="form-field">Review version<select value={version} onChange={event => setVersion(Number(event.target.value))}>{cuts.map(item => <option key={item.version} value={item.version}>Version {item.version}{item.version === project.version ? ' · latest' : ' · previous'}</option>)}</select></label>
          {cut && <><ReviewHub key={cut.preview.id} project={project} cut={cut} role={role} busy={busy} onUpdate={onUpdate}/>
            <MediaFile asset={cut.final} allowed={canReadDemoAsset(project, role, cut.final)} label={`Clean final · version ${cut.version}`} locked={cut.version !== project.version ? 'Only the approved latest version is delivered to the client.' : 'Deposited by the editor. The client receives it after approval and simulated payment release.'} />
          </>}
        </div>}
        {role === 'client' && project.stage === 'review' && version === project.version && <div className="room-actions"><button className="button button-dark" disabled={busy} onClick={() => action('approve')}><Check size={17} />Approve and release</button></div>}
        {canDispute && <div className="demo-feedback"><label className="form-field">{role === 'client' && project.stage === 'review' ? 'Revision feedback or dispute details' : 'Dispute details'}<textarea maxLength={1000} rows={3} value={feedback} onChange={event => setFeedback(event.target.value)} placeholder="e.g. At 0:03, bring the title in earlier." /></label>
          <div className="room-actions">{role === 'client' && project.stage === 'review' && version === project.version && <button className="button button-outline" disabled={busy || (!feedback.trim() && !revisionNotes.length)} onClick={() => action('revise')}>Request revision{revisionNotes.length ? ` · ${revisionNotes.length} notes` : ''}</button>}
          <button className="text-button" disabled={busy || !feedback.trim()} onClick={() => action('dispute')}>Open a dispute</button></div>
        </div>}
      </section>

      <section className="panel"><h2>Activity shared by both sides</h2><ol className="activity">{[...project.events].reverse().map((event, index) => <li key={`${event.at}-${index}`}><div><strong>{eventLabels[event.action]}</strong><time dateTime={event.at}>{dates.format(new Date(event.at))}</time></div>{event.note && <p>{event.note}</p>}</li>)}</ol></section>
    </div><aside className="panel payment-panel"><h2>Payment & access</h2><strong className="payment-total">{rupees.format(project.amountPaise / 100)}</strong><p>Simulated payment. No money moves.</p>
      <div className="payment-details"><span>Payment</span><strong>{project.stage === 'released' ? 'Demo released' : project.stage === 'refunded' ? 'Demo refunded' : ['offered', 'brief', 'declined'].includes(project.stage) ? 'Not funded' : 'Demo held'}</strong>
        <span>Source for editor</span><strong>{source && canReadDemoAsset(project, 'editor', source) ? 'Available' : 'Locked'}</strong>
        <span>Review copy</span><strong>{latest ? 'Available' : 'Not submitted'}</strong>
        <span>Final for client</span><strong>{latest && canReadDemoAsset(project, 'client', latest.final) ? 'Unlocked' : 'Locked'}</strong></div>
      {role === 'client' && project.stage === 'brief' && <button className="button button-dark" disabled={busy || !source} onClick={() => action('fund')}>Fund demo project</button>}
      {role === 'client' && project.stage === 'disputed' && <button className="button button-outline" disabled={busy} onClick={() => action('refund')}>Simulate support refund</button>}
      <p className="quiet">Approval checks that the deposited files are still available before releasing the demo final.</p>
    </aside></div>
  </>;
}
