import { ArrowDownRight, ArrowUpRight, Clapperboard, Scissors, Sparkles } from 'lucide-react';

export function RoleEntry() {
  return <main className="role-entry">
    <header className="role-masthead"><a className="role-logo" href="/" aria-label="Kriv home"><Scissors />kriv<span>.</span></a><span>INDEPENDENT MINDS. BETTER CUTS.</span><a href="/about">Meet Kriv <ArrowUpRight size={17}/></a></header>
    <section className="role-intro"><p><Sparkles size={16}/> A PLACE FOR BOTH SIDES OF THE CUT</p><h1>Great work takes <span>two.</span></h1><div><p>Bring the vision. Bring the craft.<br/>Choose your side and make something good.</p><ArrowDownRight aria-hidden="true"/></div></section>
    <div className="role-choices">
      <a className="role-choice role-client" href="/login?role=client"><div className="role-choice-top"><span>THE VISION STARTS WITH YOU</span><Clapperboard aria-hidden="true"/></div><h2>I’m a<br/><span>client.</span></h2><p>I have a story to tell.<br/>I need an editor who gets it.</p><div className="role-choice-foot"><strong>Enter Client Studio</strong><ArrowUpRight/></div><span className="role-orbit" aria-hidden="true">✳</span></a>
      <a className="role-choice role-editor" href="/login?role=editor"><div className="role-choice-top"><span>THE MAGIC IS IN YOUR HANDS</span><Scissors aria-hidden="true"/></div><h2>I’m an<br/><span>editor.</span></h2><p>I turn raw footage into a feeling.<br/>Let’s make the next great cut.</p><div className="role-choice-foot"><strong>Enter Editor Desk</strong><ArrowUpRight/></div><span className="role-orbit" aria-hidden="true">↗</span></a>
    </div>
    <footer className="role-footer"><span>Two perspectives. One shared workspace.</span><p>Choose your role first. Sign in next.</p><a href="/cost-forecast">Cost forecast <ArrowUpRight size={12}/></a><span>MAKE A LITTLE SCENE.</span></footer>
  </main>;
}
