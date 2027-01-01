'use client';

import type { ReactNode } from 'react';
import { rupees, type Editor } from '../lib/editors';
import type { Job, JobOffer, ProjectMessage } from '../lib/projects';

type Mutation = (body: Record<string, unknown>) => Promise<boolean>;

export function Conversation({ messages, busy, send, children }: {
  messages: ProjectMessage[]; busy: boolean; send: (note: string) => Promise<boolean>; children?: ReactNode;
}) {
  return <div className="work-card work-conversation">
    <h3>Messages</h3>
    {messages.length > 0 && <ol className="work-chat-thread">{messages.map(message => <li key={message.id}>
      <div><strong>{message.author}</strong><time dateTime={message.at}>{new Date(message.at).toLocaleString()}</time></div>
      <p>{message.body}</p>
    </li>)}</ol>}
    {children}
    <form className="form-stack" onSubmit={async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const note = String(new FormData(form).get('note') ?? '');
      if (await send(note)) form.reset();
    }}>
      <label className="form-field">Message<textarea name="note" rows={2} maxLength={1000} required disabled={busy}/></label>
      <button className="button button-outline" disabled={busy}>Send message</button>
    </form>
  </div>;
}

export function InterestForm({ label, busy, send }: { label: string; busy: boolean; send: (note: string) => Promise<boolean> }) {
  return <form className="form-stack" onSubmit={async event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (await send(String(new FormData(form).get('note') ?? ''))) form.reset();
  }}>
    <label className="form-field">Message (optional)<textarea name="note" rows={2} maxLength={1000} disabled={busy}/></label>
    <button className="button button-dark" disabled={busy}>{label}</button>
  </form>;
}

export function JobsBoard({ jobs, jobId, busy, mutate }: { jobs: Job[]; jobId: string | null; busy: boolean; mutate: Mutation }) {
  const available = jobId && jobs.some(job => job.id === jobId) ? jobs.filter(job => job.id === jobId) : jobs;
  return <section className="work-match-list">
    <div className="work-heading"><div><h1>Find jobs</h1><p>Apply at the price set by the client.</p></div></div>
    {!jobs.length && <p className="work-empty">No job openings yet. Publish your editor profile to see available jobs.</p>}
    {available.map(job => <article className="work-card work-match-list" key={job.id}>
      <h2>{job.title}</h2><p>{job.buyerName} · {rupees.format(job.amountPaise / 100)}</p><p className="work-chat-body">{job.brief}</p>
      {job.offer && <Conversation messages={job.offer.messages} busy={busy}
        send={note => mutate({ id: job.id, action: 'message', note })}/>}
      {job.offer?.direction === 'apply' ? <p role="status">Application sent. Waiting for the client.</p> : <InterestForm
        label={job.offer?.direction === 'invite' ? 'Accept invitation' : 'Apply for job'} busy={busy}
        send={note => mutate({ id: job.id, action: 'interest', note })}/>}
    </article>)}
  </section>;
}

export function OpeningOffers({ offers, editors, busy, mutate }: {
  offers: JobOffer[]; editors: Editor[]; busy: boolean; mutate: Mutation;
}) {
  return <div className="work-match-list">
    <section className="work-card">
      <h2>Invite an editor</h2>
      <form className="form-stack" onSubmit={async event => {
        event.preventDefault();
        const form = event.currentTarget;
        if (await mutate({ action: 'interest', ...Object.fromEntries(new FormData(form)) })) form.reset();
      }}>
        <label className="form-field">Editor<select name="editorId" required defaultValue="" disabled={busy}>
          <option value="" disabled>Choose an editor</option>
          {editors.filter(editor => !offers.some(offer => offer.editorId === editor.id)).map(editor => <option key={editor.id} value={editor.id}>{editor.name}</option>)}
        </select></label>
        <label className="form-field">Message (optional)<textarea name="note" rows={2} maxLength={1000} disabled={busy}/></label>
        <button className="button button-dark" disabled={busy}>Send invitation</button>
      </form>
    </section>
    {offers.map(offer => <article className="work-card work-match-list" key={offer.editorId}>
      <h2>{offer.editorName}</h2>
      <p>{offer.direction === 'invite' ? 'Invitation sent. Waiting for the editor.' : 'Applied at your project price.'}</p>
      <Conversation messages={offer.messages} busy={busy} send={note => mutate({ action: 'message', editorId: offer.editorId, note })}/>
      {offer.direction === 'apply' && <InterestForm label="Accept application" busy={busy}
        send={note => mutate({ action: 'interest', editorId: offer.editorId, note })}/>}
    </article>)}
  </div>;
}
