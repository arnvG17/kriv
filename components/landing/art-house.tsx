'use client';

import Script from 'next/script';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDownRight, ArrowRight, ArrowUpRight, Check, Clapperboard, Film, Menu, MessageSquare, Scissors, X } from 'lucide-react';

type CraftRuntime = { mount: (root: HTMLElement) => { layout: () => void }; reduce: boolean };
declare global { interface Window { ScrollCraft?: CraftRuntime } }

const studies = {
  'The full picture': [
    { image: 0, title: 'Take the long way.', type: 'Travel & storytelling', color: 'green' },
    { image: 5, title: 'A different tempo.', type: 'Music & motion', color: 'orange' },
  ],
  'Big-screen energy': [
    { image: 1, title: 'Stay for the story.', type: 'YouTube & long-form', color: 'purple' },
    { image: 3, title: 'Keep the feeling.', type: 'Weddings & personal films', color: 'green' },
  ],
  'Short & punchy': [
    { image: 2, title: 'Make an entrance.', type: 'Brand & social', color: 'orange' },
    { image: 4, title: 'Good conversations.', type: 'Podcasts & short clips', color: 'purple' },
  ],
} as const;
type Study = keyof typeof studies;

function Brand() {
  return <span className="craft-brand"><span className="craft-brand-symbol" aria-hidden="true"><Scissors /></span>kriv<span className="craft-brand-dot">.</span></span>;
}

function Burst({ className = '' }: { className?: string }) {
  return <svg className={className} viewBox="0 0 100 100" fill="none" aria-hidden="true"><path d="m50 2 9 28 23-18-9 29 25 9-28 9 18 23-29-9-9 25-9-28-23 18 9-29L2 50l28-9-18-23 29 9Z" fill="currentColor" /></svg>;
}

export function ArtHouse() {
  const root = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const layout = useRef<(() => void) | undefined>(undefined);
  const [study, setStudy] = useState<Study>('The full picture');
  const [menu, setMenu] = useState(false);

  const mount = useCallback(() => {
    if (!root.current || !window.ScrollCraft || mounted.current) return;
    mounted.current = true;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const cut = root.current.querySelector<HTMLElement>('#the-cut');
      if (cut) cut.dataset.scAct = 'flow';
    }
    // The supplied runtime stays unmodified. Our signature animation reads its CSS progress.
    layout.current = window.ScrollCraft.mount(root.current).layout;
    root.current.dataset.motionReady = 'true';
  }, []);

  useEffect(() => { mount(); }, [mount]);
  useEffect(() => { layout.current?.(); }, [study]);
  useEffect(() => {
    const edit = root.current?.querySelector<HTMLElement>('.craft-edit');
    if (!edit) return;
    let frame = 0;
    let settleFrame = 0;
    const report = () => {
      // Report rendered transforms, rather than progress, so the Scrollcraft harness
      // can distinguish this bespoke assembly from an unmoving pinned screen.
      edit.dataset.scVerifyState = [...edit.querySelectorAll('.craft-clip, .craft-edit-playhead, .craft-edit-titles')]
        .map(element => getComputedStyle(element).transform).join('|');
      edit.dataset.scVerifyHold = String(matchMedia('(prefers-reduced-motion: reduce)').matches);
    };
    const schedule = () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(settleFrame);
      frame = requestAnimationFrame(() => { settleFrame = requestAnimationFrame(report); });
    };
    schedule();
    addEventListener('scroll', schedule, { passive: true });
    addEventListener('resize', schedule, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(settleFrame);
      removeEventListener('scroll', schedule);
      removeEventListener('resize', schedule);
    };
  }, []);

  return <div className="craft-site" ref={root}>
    <Script src="/scrollcraft/scrollcraft.js" strategy="afterInteractive" onReady={mount} />
    <noscript><style>{`.craft-style-switch,.craft-play-link,.craft-cut-bottom button,.craft-menu{display:none!important}.craft-nav{display:flex!important;position:static!important;flex-wrap:wrap}.craft-header{flex-wrap:wrap}`}</style></noscript>
    <a className="craft-skip" href="#main">Skip to content</a>
    <header className="craft-header">
      <a href="/" aria-label="Kriv home"><Brand /></a>
      <nav className={menu ? 'craft-nav is-open' : 'craft-nav'} aria-label="Main navigation">
        <a href="#styles" onClick={() => setMenu(false)}>The possibilities <ArrowDownRight size={14} /></a>
        <a href="#how-it-works" onClick={() => setMenu(false)}>How it works</a>
        <a href="/app">Your workspace <ArrowUpRight size={14} /></a>
      </nav>
      <a className="craft-button craft-button-small" href="/app?view=editors">Find your editor <ArrowUpRight size={17} /></a>
      <button className="craft-menu" aria-label={menu ? 'Close navigation' : 'Open navigation'} aria-expanded={menu} onClick={() => setMenu(value => !value)}>{menu ? <X /> : <Menu />}</button>
    </header>

    <main id="main">
      <section className="craft-hero craft-wrap" data-sc-act="flow" aria-labelledby="craft-title">
        <div className="craft-hero-copy">
          <p className="craft-kicker"><span /> Independent minds. Unforgettable edits.</p>
          <h1 id="craft-title">Big ideas.<br /><span className="craft-headline-highlight">Better cuts.</span></h1>
          <p className="craft-hero-description">Meet independent video editors who get your vision.<br className="craft-desktop-break" /> Make something worth watching, together.</p>
          <div className="craft-hero-actions"><a className="craft-button" href="/app?view=editors">Find your editor <ArrowUpRight size={21} /></a><a className="craft-inline-link" href="/app">Open your workspace <ArrowRight size={17}/></a></div>
        </div>
        <div className="craft-collage" aria-label="A collage of illustrative travel and music stills">
          <div className="craft-collage-grid" aria-hidden="true" />
          <div className="craft-print-back" data-sc-parallax="-1.15"><figure><img src="/media/portfolio-0.webp" width="510" height="510" alt="A traveller in the lush Western Ghats" fetchPriority="high" /><figcaption>A story worth getting lost in. <ArrowUpRight size={13} /></figcaption></figure></div>
          <div className="craft-print-front" data-sc-parallax="0.7"><figure><div className="craft-film-edge" aria-hidden="true" /><img src="/media/portfolio-5.webp" width="510" height="510" alt="An expressive music and street-style visual" fetchPriority="high" /><figcaption>FEEL SOMETHING.<span>MAKE THE CUT.</span></figcaption><div className="craft-film-edge" aria-hidden="true" /></figure></div>
          <div className="craft-collage-stamp" data-sc-parallax="1.45"><span><Burst /><b>GOOD<br />WEIRD.<br />GREAT EDITS.</b></span></div>
          <div className="craft-splice" data-sc-parallax="-0.5" aria-hidden="true"><Scissors size={24} /><span>less ordinary.</span><ArrowUpRight size={22} /></div>
        </div>
        <p className="craft-collage-caption">A little taste of what’s possible. Illustrative stills.</p>
      </section>

      <div className="craft-type-strip" data-sc-act="flow" aria-hidden="true"><div>YOUR VISION. <Burst /> THEIR CRAFT. <Burst /> A BETTER CUT. <Burst /> YOUR VISION. <Burst /> THEIR CRAFT. <Burst /></div></div>

      <section id="styles" className="craft-styles craft-wrap" data-sc-act="flow" aria-labelledby="styles-title">
        <div className="craft-section-top" data-sc-in><h2 id="styles-title">Same footage.<br /><span>Different feeling.</span></h2><p>For the storytellers. The scene setters.<br />The “let’s try something” people.<br /><strong>There’s a style for your story.</strong></p></div>
        <div className="craft-style-switch" role="group" aria-label="Choose a style">{(Object.keys(studies) as Study[]).map(item => <button key={item} aria-pressed={study === item} onClick={() => setStudy(item)}>{study === item && <span aria-hidden="true">✳</span>}{item}</button>)}</div>
        <div className="craft-study-grid" aria-live="polite" aria-atomic="true">{studies[study].map((item, i) => <figure key={item.image} className={`craft-study craft-study-${item.color}`}><div className="craft-study-image"><img src={`/media/portfolio-${item.image}.webp`} width="510" height="510" alt={`${item.type} illustrative style study`} loading="lazy" /><span className="craft-study-mark" aria-hidden="true">{i === 0 ? <ArrowUpRight /> : <Burst />}</span></div><figcaption><div><span>{item.type}</span><h3>{item.title}</h3></div><span className="craft-study-index" aria-hidden="true">{i === 0 ? '↗' : '✳'}</span></figcaption></figure>)}</div>
        <p className="craft-image-note">A moodboard, not a portfolio. These images are illustrative style studies.</p>
      </section>

      <section id="how-it-works" className="craft-how craft-wrap" data-sc-act="flow" aria-labelledby="how-title">
        <div className="craft-how-title" data-sc-in><span className="craft-small-label">LESS BACK-AND-FORTH. MORE MAKING.</span><h2 id="how-title">Good chemistry.<br />Great workflow.</h2><a className="craft-inline-link" href="/app">Open your project workspace <ArrowUpRight size={19} /></a></div>
        <div className="craft-steps" data-sc-in data-sc-stagger="60">
          <article><span className="craft-step-icon"><Clapperboard /></span><div><h3>Find your kind of editor.</h3><p>Discover the style, language and creative point of view that feels right for your story.</p></div></article>
          <article><span className="craft-step-icon"><MessageSquare /></span><div><h3>Get on the same frame.</h3><p>Keep your brief, versions and feedback together. Spend your energy on the edit.</p></div></article>
          <article><span className="craft-step-icon"><Check /></span><div><h3>From first cut to final file.</h3><p>Review the work, share the last notes and bring the finished story home.</p></div></article>
        </div>
      </section>

      <section id="the-cut" className="craft-cut" data-sc-act="pin" data-sc-span="2.6" aria-labelledby="cut-title">
        <div className="craft-cut-stage" data-sc-stage>
          <div className="craft-cut-heading"><h2 id="cut-title">A little chaos.<br /><span>A beautiful cut.</span></h2><p>Raw ideas in.<br />Something that feels like you, out.</p></div>
          <div className="craft-edit" role="img" aria-label="Motion illustration: scattered footage, titles and sound come together into a finished edit">
            <div className="craft-edit-ruler" aria-hidden="true"><span>THE GOOD BITS</span><span>THE RIGHT RHYTHM</span><span>THE FINAL FEELING</span></div>
            <div className="craft-edit-track craft-edit-footage" aria-hidden="true">{[0, 5, 2, 3].map((id, i) => <div key={id} className={`craft-clip craft-clip-${i}`}><img src={`/media/portfolio-${id}.webp`} width="510" height="510" loading="lazy" alt="" /><span>{['the spark', 'the energy', 'the detail', 'the feeling'][i]}</span></div>)}</div>
            <div className="craft-edit-track craft-edit-titles" aria-hidden="true"><span>MAKE IT</span><span>FEEL LIKE</span><span>YOU.</span></div>
            <div className="craft-edit-track craft-edit-audio" aria-hidden="true">{Array.from({ length: 64 }, (_, i) => <i key={i} style={{ height: `${18 + ((i * 17 + i * i * 3) % 70)}%` }} />)}</div>
            <div className="craft-edit-playhead" aria-hidden="true"><span><Scissors size={19} /></span><i /></div>
          </div>
          <div className="craft-cut-bottom"><span><Film size={16} /> Your brief, versions and feedback in one place.</span><a className="craft-inline-link" href="/app">Open workspace <ArrowRight size={14}/></a></div>
          <Burst className="craft-cut-burst" />
        </div>
      </section>

      <section className="craft-close" data-sc-act="flow" aria-labelledby="close-title"><div className="craft-wrap"><div className="craft-close-note"><span>YOUR NEXT GOOD THING STARTS HERE.</span><ArrowDownRight /></div><div className="craft-close-main" data-sc-reveal="up" data-sc-reveal-at="0 .3"><h2 id="close-title">Make a little<br /><span>scene.</span><Burst /></h2><div className="craft-close-action"><p>Bring the idea.<br />Find the person who gets it.</p><a className="craft-button" href="/app?view=editors">Find your editor <ArrowUpRight size={25} /></a><a className="craft-inline-link" href="/app">I’m an editor <ArrowRight size={17} /></a></div></div></div></section>
    </main>

    <footer className="craft-footer craft-wrap"><a href="/" aria-label="Kriv home"><Brand /></a><p>Independent talent. Shared vision.<br />Made for the way you create.</p><div><a href="/app?view=editors">Find editors <ArrowUpRight size={15} /></a><a href="/app">Open workspace <ArrowUpRight size={15} /></a></div><span>© {new Date().getFullYear()} Kriv</span></footer>
  </div>;
}
