import { ArrowRight, ShieldCheck } from 'lucide-react';

export function LoginEntry({ connected, signInStatus, next = '/app' }: { connected: boolean; signInStatus?: string; next?: string }) {
  return <main className="work-login"><a href="/" className="work-brand">kriv<span>.</span></a><section className="work-login-card">
    <span className="eyebrow">THE NEXT CUT STARTS HERE</span><h1>Your work.<br/>One workspace.</h1><p>Share footage, review edits, and deliver the final together.</p>
    {connected ? <a className="button button-dark work-google" href={`/api/auth/login?next=${encodeURIComponent(next)}`}><span aria-hidden="true">G</span>Continue with Google<ArrowRight size={18}/></a> : <><button className="button button-dark work-google" disabled>Google sign-in unavailable</button><p className="error" role="alert">The workspace owner needs to finish connecting sign-in. Please try again once setup is complete.</p></>}
    {connected && signInStatus === 'failed' && <p className="error" role="alert">Sign-in did not complete. Continue with Google to try again.</p>}
    {connected && signInStatus === 'unavailable' && <p className="error" role="alert">The workspace could not connect. Please try again.</p>}
    <p className="work-login-note">Your first sign-in creates your account. One account can hire editors and take editing jobs.</p>
    <div className="work-login-footnote"><ShieldCheck size={17}/><span>Private projects and real file sharing. Payments use simulated escrow; no real money moves.</span></div>
  </section></main>;
}
