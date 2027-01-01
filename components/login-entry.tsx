import { ArrowLeft, ArrowRight, Scissors, ShieldCheck } from 'lucide-react';
import { RoleEntry } from './role-entry';
import { signInDestination } from '../lib/live-auth';

const failureMessages: Record<string, string> = {
  missing_cookie: 'Your sign-in expired or this browser blocked the sign-in cookie. Start again here and finish in the same browser tab.',
  state_mismatch: 'This sign-in belongs to an earlier attempt. Start again here and finish in the same browser tab.',
  nonce_mismatch: 'Your sign-in verification expired. Please start again.',
  google_declined: 'Google sign-in was cancelled or denied. Please try again and complete the Google account prompt.',
  google_exchange: 'Google could not complete this sign-in. Please start again. If it repeats, share error code google_exchange.',
  google_identity: 'Your Google identity could not be verified. Please retry. Error code: google_identity.',
  missing_identity: 'Google did not return your identity. Please retry. Error code: missing_identity.',
  unverified_email: 'Sign in with a Google account that has a verified email address.',
  account_session: 'Your account session could not be saved. Please retry shortly. Error code: account_session.',
};

export function LoginEntry({ connected, signInStatus, failureReason, next, role, dummy = false }: { connected: boolean; signInStatus?: string; failureReason?: string; next?: string; role?: 'client' | 'editor'; dummy?: boolean }) {
  if (!role) return <RoleEntry/>;
  const editor = role === 'editor';
  const destination = next ? signInDestination(next) : editor ? '/app?role=editor' : '/app?role=client&view=editors';
  return <main className={`work-login login-${role}`}><header className="login-masthead"><a href="/" className="role-logo"><Scissors/>kriv<span>.</span></a><a href="/" className="login-back"><ArrowLeft size={16}/>Change role</a></header><div className="login-composition"><section className="login-poster"><span>{editor ? 'YOUR CRAFT. YOUR NEXT CHAPTER.' : 'YOUR VISION. THE RIGHT COLLABORATOR.'}</span><h1>{editor ? <>Make<br/>the cut.</> : <>Make<br/>it happen.</>}</h1><p>{editor ? 'A desk for your edits, your feedback and your next great collaboration.' : 'A studio for your ideas, your editors and everything you make together.'}</p><Scissors className="login-poster-symbol" aria-hidden="true"/></section><section className="work-login-card"><span className="login-role-label">{editor ? 'EDITOR DESK' : 'CLIENT STUDIO'}</span><h2>Good to have<br/>you here.</h2><p>Sign in or create your account to {editor ? 'start editing.' : 'find your editor.'}</p>
    {dummy && <form action="/api/auth/dummy" method="post" className="form-stack"><input type="hidden" name="role" value={role}/><input type="hidden" name="next" value={destination}/><button className="button button-dark" type="submit">{editor ? 'Dummy login as editor' : 'Dummy login as client'}<ArrowRight size={18}/></button><p className="quiet">Test access with real files and virtual money. Your test session lasts 24 hours.</p></form>}
    {connected ? <a className="button button-dark work-google" href={`/api/auth/login?role=${role}&next=${encodeURIComponent(destination)}`}><span aria-hidden="true">G</span>Continue with Google<ArrowRight size={18}/></a> : <><button className="button button-dark work-google" disabled>Google sign-in unavailable</button><p className="error" role="alert">Sign-in setup is not complete yet. Please try again once it is connected.</p></>}
    {signInStatus === 'failed' && <p className="error" role="alert">{(failureReason && failureMessages[failureReason]) || 'Sign-in did not complete. Please try again.'}</p>}
    {signInStatus === 'unavailable' && <p className="error" role="alert">The workspace could not connect. Please try again.</p>}
    <p className="work-login-note">New here? Your first sign-in creates your account. You can switch between hiring and editing later.</p><div className="work-login-footnote"><ShieldCheck size={17}/><span>Private projects and real file sharing. Payments use simulated escrow; no real money moves.</span></div></section></div></main>;
}
