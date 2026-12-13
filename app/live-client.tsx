'use client';

import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { categories, type Editor } from '../lib/editors';
import { transferMedia, type MediaSlot, type MediaTransfer } from '../lib/media-transfer';

export async function postJson<T>(path: string, body: object): Promise<T> {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json().catch(() => null);
  if (!data) throw new Error('The server could not respond. Please try again.');
  if (!response.ok) throw new Error(data.error || 'The request failed.');
  return data;
}

type CheckoutOptions = { key: string; order_id: string; amount: number; currency: string; name: string;
  handler: () => void; modal: { ondismiss: () => void } };
type CheckoutWindow = Window & { Razorpay?: new (options: CheckoutOptions) => { open: () => void } };
let script: Promise<void> | undefined;

async function checkoutScript() {
  if ((window as CheckoutWindow).Razorpay) return;
  script ??= new Promise<void>((resolve, reject) => {
    const tag = document.createElement('script');
    tag.src = 'https://checkout.razorpay.com/v1/checkout.js';
    tag.async = true;
    tag.onload = () => resolve();
    tag.onerror = () => { tag.remove(); script = undefined; reject(new Error('Could not load secure checkout.')); };
    document.head.append(tag);
  });
  await script;
}

export async function openCheckout(id: string) {
  await checkoutScript();
  const Razorpay = (window as CheckoutWindow).Razorpay;
  if (!Razorpay) throw new Error('Could not load secure checkout.');
  const order = await postJson<{ key: string; orderId: string; amount: number }>('/api/projects', { action: 'checkout', id });
  await new Promise<void>((resolve, reject) => {
    try {
      new Razorpay({ key: order.key, order_id: order.orderId, amount: order.amount, currency: 'INR', name: 'Kriv',
        handler: resolve, modal: { ondismiss: resolve } }).open();
    } catch { reject(new Error('Could not open secure checkout.')); }
  });
  await postJson('/api/projects', { action: 'verify-payment', id });
}

type Kind = 'source' | 'preview' | 'final';

export function UploadPanel({ projectId, source, onDone }: { projectId: string; source: boolean; onDone: () => Promise<void> }) {
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState<Partial<Record<Kind, { file: File; id: string }>>>({});
  const transfers = useRef<Partial<Record<Kind, { file: File; transfer: MediaTransfer }>>>({});

  async function upload(file: File, kind: Kind) {
    if (!(file instanceof File) || !file.size) throw new Error('Choose a non-empty file.');
    const existing = completed[kind];
    if (existing?.file === file) return existing.id;
    const label = kind === 'source' ? 'Footage' : kind === 'preview' ? 'Preview' : 'Clean final';
    setStatus(`${label} · 0%`);
    let pending = transfers.current[kind];
    if (!pending || pending.file !== file) {
      const slot = await postJson<MediaSlot>('/api/media', { action: 'start', projectId, kind, name: file.name, size: file.size });
      pending = { file, transfer: { slot, parts: [] } };
      transfers.current[kind] = pending;
    }
    const id = await transferMedia(projectId, pending.transfer, file, postJson,
      percentage => setStatus(`${label} · ${percentage}%`));
    setCompleted(previous => ({ ...previous, [kind]: { file, id } }));
    return id;
  }

  return <form className="form-stack upload-panel" onSubmit={async event => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setError('');
    setBusy(true);
    try {
      if (source) {
        await upload(form.get('source') as File, 'source');
      } else {
        const previewId = await upload(form.get('preview') as File, 'preview');
        const finalId = await upload(form.get('final') as File, 'final');
        await postJson('/api/media', { action: 'submit', projectId, previewId, finalId });
      }
      await onDone();
      setStatus(source ? 'Footage uploaded.' : 'Cut submitted.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Upload failed.');
      setStatus('');
    } finally { setBusy(false); }
  }}>
    {source ? <label className="form-field">Source footage · MP4 or ZIP<input type="file" name="source" accept=".mp4,.zip" required disabled={busy} /></label> : <>
      <label className="form-field">Watermarked preview · MP4<input type="file" name="preview" accept=".mp4" required disabled={busy} /></label>
      <p className="quiet">Export H.264 with the watermark burned in. The buyer can see this copy during review.</p>
      <label className="form-field">Clean final · MP4<input type="file" name="final" accept=".mp4" required disabled={busy} /></label>
    </>}
    {status && <p role="status" className="quiet">{status}</p>}
    {error && <p role="alert" className="error">{error}</p>}
    <button className="button button-dark" disabled={busy} type="submit"><Upload size={18} />{source ? 'Upload footage' : 'Submit cut for review'}</button>
  </form>;
}

export function ProfileForm({ profile, onSave }: { profile: (Editor & { enabled: boolean }) | null; onSave: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return <form className="form-stack" onSubmit={async event => {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      await postJson('/api/workspace', body);
      await onSave();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save your profile.'); }
    finally { setBusy(false); }
  }}>
    {profile && <p className="quiet">{profile.enabled ? 'Profile is listed in the directory.' : `Your profile is pending payment onboarding. Profile ID ${profile.id}`}</p>}
    <label className="form-field">City<input name="city" defaultValue={profile?.city} required maxLength={70} /></label>
    <label className="form-field">Specialty<select name="category" defaultValue={profile?.category} required>{categories.slice(1).map(item => <option key={item}>{item}</option>)}</select></label>
    <label className="form-field">Languages, separated by commas<input name="languages" placeholder="Hindi, English" defaultValue={profile?.languages.join(', ')} required maxLength={150} /></label>
    <label className="form-field">Fixed starting price in rupees<input name="rate" type="number" min={500} max={100000} defaultValue={profile?.rate} required /></label>
    <label className="form-field">Portfolio title<input name="portfolio" defaultValue={profile?.portfolio} required maxLength={80} /></label>
    <label className="form-field">Public portfolio link<input name="portfolioUrl" type="url" defaultValue={profile?.portfolioUrl} required /></label>
    <label className="form-field">About your work<textarea name="about" rows={3} defaultValue={profile?.about} required maxLength={650} /></label>
    {error && <p role="alert" className="error">{error}</p>}
    <button className="button button-dark" disabled={busy} type="submit">Save editor profile</button>
  </form>;
}
