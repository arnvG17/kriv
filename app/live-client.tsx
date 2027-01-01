'use client';

import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { categories, type Editor } from '../lib/editors';
import { transferMedia, type MediaSlot, type MediaTransfer } from '../lib/media-transfer';
import { createReviewExport } from '../lib/review-export';

export async function postJson<T>(path: string, body: object): Promise<T> {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  if (response.status === 401) { window.location.assign('/login'); throw new Error('Sign in again to continue.'); }
  if (!data || !response.ok) {
    throw Object.assign(new Error(data?.error || 'The server could not save this change. Please try again.'), { status: response.status });
  }
  return data;
}

type Kind = 'source' | 'preview' | 'final';

export function UploadPanel({ projectId, source, canUseMockSource, onDone, onBusyChange }: {
  projectId: string; source: boolean; canUseMockSource?: boolean; onDone: () => Promise<void>; onBusyChange?: (busy: boolean) => void;
}) {
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sourceInput = useRef<HTMLInputElement>(null);
  const finalInput = useRef<HTMLInputElement>(null);
  const generatedReview = useRef<{ final: File; preview: File } | null>(null);
  const completed = useRef(new Map<File, string>());
  const transfers = useRef(new Map<File, MediaTransfer>());

  async function upload(file: File, kind: Kind) {
    const done = completed.current.get(file);
    if (done) return done;
    let transfer = transfers.current.get(file);
    if (!transfer) {
      const slot = await postJson<MediaSlot>('/api/media', { action: 'start', projectId, kind, name: file.name, size: file.size });
      transfer = { slot, parts: [] }; transfers.current.set(file, transfer);
    }
    const id = await transferMedia(projectId, transfer, file, postJson, percentage => setStatus(`${file.name} · ${percentage}%`));
    completed.current.set(file, id);
    return id;
  }

  async function addMockSource() {
    if (busy) return;
    setError(''); setStatus(''); setBusy(true); onBusyChange?.(true);
    try {
      await postJson('/api/media', { action: 'mock_source', projectId });
      setStatus('Mock source footage added.');
      try { await onDone(); }
      catch { setError('The clip was added. Use Refresh to see it in the project.'); }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not add mock source footage.');
    } finally { setBusy(false); onBusyChange?.(false); }
  }

  return <form className="form-stack upload-panel" onSubmit={async event => {
    event.preventDefault(); if (busy) return;
    const element = event.currentTarget;
    const sourceFiles = Array.from(sourceInput.current?.files ?? []);
    const final = finalInput.current?.files?.[0];
    if (source ? !sourceFiles.length || sourceFiles.some(file => !file.size) : !final?.size) {
      setError('Choose non-empty files.');
      return;
    }
    if (!source && final && (final.size > 2 * 1024 ** 3 || !/\.mp4$/i.test(final.name))) {
      setError('Choose an MP4 up to 2 GB.');
      return;
    }
    setError(''); setBusy(true); onBusyChange?.(true);
    try {
      if (source) { for (const file of sourceFiles) await upload(file, 'source'); }
      else if (final) {
        if (generatedReview.current?.final !== final) {
          setStatus('Preparing watermarked review…');
          const preview = await createReviewExport(final, percent => setStatus(`Preparing watermarked review · ${percent}%`));
          generatedReview.current = { final, preview };
        }
        const { preview } = generatedReview.current;
        const previewId = await upload(preview, 'preview');
        const finalId = await upload(final, 'final');
        await postJson('/api/media', { action: 'submit', projectId, previewId, finalId });
      }
      setStatus(source ? 'Files saved in cloud storage.' : 'Version published for client review.');
      element.reset(); completed.current.clear(); transfers.current.clear(); generatedReview.current = null;
      try { await onDone(); }
      catch { setError('The files were saved, but the project could not refresh. Use Refresh to reload its saved state.'); }
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : 'Upload failed.';
      setError(transfers.current.size > 0 ? `${message} Submit again to retry. After refreshing, reselect the files to start again.` : message);
      setStatus('');
    }
    finally { setBusy(false); onBusyChange?.(false); }
  }}>
    {source ? <>
      <label className="form-field">Source files<input ref={sourceInput} type="file" name="source" accept=".mp4,.zip" multiple required disabled={busy}/></label>
      <p className="quiet">MP4 or ZIP · up to 2 GB per file. You can select several files.</p>
    </> : <>
      <label className="form-field">Clean final · MP4<input ref={finalInput} type="file" name="final" accept=".mp4" required disabled={busy} onChange={() => {
        generatedReview.current = null; completed.current.clear(); transfers.current.clear();
      }}/></label>
      <p className="quiet">Up to 2 GB. Kriv creates a watermarked review at up to 480p. The clean final unlocks for the client after approval.</p>
    </>}
    {status && <p role="status" className="quiet">{status}</p>}
    {busy && <p className="quiet">Keep this page open until the transfer finishes.</p>}
    {error && <p role="alert" className="error">{error}</p>}
    <button className="button button-dark" disabled={busy} type="submit"><Upload size={17}/>{busy ? 'Transferring…' : source ? 'Upload source files' : 'Publish version for review'}</button>
    {source && canUseMockSource && <>
      <button type="button" className="button button-outline" onClick={addMockSource} disabled={busy}>Use mock source footage</button>
      <p className="quiet">Adds a sample clip for test checkout.</p>
    </>}
  </form>;
}

export function ProfileForm({ profile, onSave }: { profile: (Editor & { enabled: boolean }) | null; onSave: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="form-stack" onSubmit={async event => {
    event.preventDefault(); setBusy(true); setError('');
    try { await postJson('/api/workspace', Object.fromEntries(new FormData(event.currentTarget))); await onSave(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save your profile.'); }
    finally { setBusy(false); }
  }}>
    <p className="quiet">Your profile appears in Find editors. Clients can send you real projects; payments use simulated escrow.</p>
    <label className="form-field">City<input name="city" defaultValue={profile?.city} required maxLength={70}/></label>
    <label className="form-field">Specialty<select name="category" defaultValue={profile?.category} required>{categories.slice(1).map(item => <option key={item}>{item}</option>)}</select></label>
    <label className="form-field">Languages<input name="languages" placeholder="Hindi, English" defaultValue={profile?.languages.join(', ')} required maxLength={150}/></label>
    <label className="form-field">Project price in rupees<input name="rate" type="number" min={500} max={100000} defaultValue={profile?.rate} required/></label>
    <label className="form-field">Portfolio title<input name="portfolio" defaultValue={profile?.portfolio} required maxLength={80}/></label>
    <label className="form-field">Portfolio link<input name="portfolioUrl" type="url" defaultValue={profile?.portfolioUrl} required/></label>
    <label className="form-field">About your work<textarea name="about" rows={3} defaultValue={profile?.about} required maxLength={650}/></label>
    {error && <p role="alert" className="error">{error}</p>}
    <button className="button button-dark" disabled={busy} type="submit">{busy ? 'Saving…' : 'Save and list my profile'}</button>
  </form>;
}
