'use client';
import { useEffect, useRef, useState } from 'react';
import { Check, Clock3, MessageSquare, ShieldCheck } from 'lucide-react';
import type { Project } from '../../lib/projects';
import { addReviewNote, resolveReviewNote, type DemoRole, type DemoSubmission } from '../../lib/demo/media-rules';
import { readDemoFile } from '../../lib/demo/media-storage';

export const timecode = (seconds: number) => `${Math.floor(seconds / 60).toString().padStart(2, '0')}:${Math.floor(seconds % 60).toString().padStart(2, '0')}`;

export function ReviewHub({ project, cut, role, busy, onUpdate }: { project: Project; cut: DemoSubmission; role: DemoRole; busy: boolean; onUpdate: (project: Project) => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [text, setText] = useState('');
  const [dimensions, setDimensions] = useState('');
  const isImage = cut.preview.type.startsWith('image/');
  const notes = (project.demoMedia?.notes ?? []).filter(note => note.version === cut.version);
  const canComment = role === 'client' && project.stage === 'review' && cut.version === project.version;
  useEffect(() => {
    let active = true; let localUrl = '';
    setUrl(''); setError(''); setSeconds(0); setText(''); setDimensions('');
    readDemoFile(cut.preview).then(blob => { if (active) { localUrl = URL.createObjectURL(blob); setUrl(localUrl); } }).catch(reason => { if (active) setError(reason.message); });
    return () => { active = false; if (localUrl) URL.revokeObjectURL(localUrl); };
  }, [cut.preview.id]);
  function submit() {
    try { onUpdate(addReviewNote(project, role, cut.version, isImage ? 0 : seconds, text)); setText(''); setError(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not add note.'); }
  }
  return <section className="review-hub" aria-label="Media review hub">
    <header className="review-hub-heading"><div><span className="eyebrow">THE REVIEW ROOM</span><h3>Every detail. Every frame.</h3></div><span className="setup-tag"><ShieldCheck size={14}/>Protected copy · v{cut.version}</span></header>
    <div className="review-screen">
      {!url && !error && <p>Opening your stored preview…</p>}
      {url && (isImage ? <img src={url} alt="Watermarked review copy" onLoad={event => setDimensions(`${event.currentTarget.naturalWidth} × ${event.currentTarget.naturalHeight}`)} onError={() => setError('This preview image could not be decoded.')}/>
        : <video ref={video} src={url} controls playsInline controlsList="nodownload" preload="auto" aria-label="Watermarked review video" onTimeUpdate={event => setSeconds(event.currentTarget.currentTime)} onLoadedMetadata={event => setDimensions(`${event.currentTarget.videoWidth} × ${event.currentTarget.videoHeight}`)} onError={() => setError('This preview cannot play in this browser. Try Chrome or a different export.')}/>)}
    </div>
    <div className="review-spec"><span>{dimensions || 'Stored preview'} · watermark baked into the file</span><span>Clean original held separately</span></div>
    <p className="quiet">A reduced-resolution review copy discourages reuse; it cannot prevent screenshots or recordings. Demo files stay on this device.</p>
    <div className="review-comments">
      <h3><MessageSquare size={19}/> Correction notes <span>{notes.length}</span></h3>
      {canComment && <div className="review-composer"><button className="timestamp-chip" disabled={busy || !url} onClick={() => { video.current?.pause(); setSeconds(video.current?.currentTime ?? 0); }}><Clock3 size={15}/>{isImage ? 'Image note' : `${timecode(seconds)} · tag this moment`}</button>
        <label className="form-field">What needs changing?<textarea rows={3} maxLength={1000} value={text} onFocus={() => video.current?.pause()} onChange={event => setText(event.target.value)} placeholder={isImage ? 'e.g. Make the logo bigger in the top corner.' : 'e.g. Cut earlier here and bring the title in on the beat.'}/></label>
        <button className="button button-dark" disabled={busy || !url || !text.trim()} onClick={submit}>Add correction at {isImage ? 'this image' : timecode(seconds)}</button><p className="quiet">Add your notes, then use Request revision below to send the cut back.</p>
      </div>}
      {notes.length === 0 && <p className="quiet">{role === 'editor' ? 'Client corrections will appear here, attached to this version.' : 'Play, pause, and tag the moment you want changed.'}</p>}
      <ol className="review-note-list">{notes.map(note => <li key={note.id} className={note.resolved ? 'addressed' : ''}><div><button className="timestamp-chip" onClick={() => { if (video.current) { video.current.currentTime = note.seconds; video.current.pause(); } setSeconds(note.seconds); }}>{isImage ? 'Image' : timecode(note.seconds)}</button><span>Client · v{note.version}</span><span>{note.resolved ? 'Addressed by editor' : 'Change requested'}</span></div><p>{note.text}</p>
        {role === 'editor' && ['review', 'revision', 'funded'].includes(project.stage) && <button className="text-button" disabled={busy} onClick={() => onUpdate(resolveReviewNote(project, role, note.id))}><Check size={15}/>{note.resolved ? 'Reopen note' : 'Mark addressed'}</button>}</li>)}</ol>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
