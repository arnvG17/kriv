# Final build and verification

The public `/` route is now a static, responsive art-house landing page. The existing connected workspace remains at `/app`; the primary action opens `/app?view=editors` through its existing sign-in gate. No deployment or provider writes were performed.

## Design record

Grammar: editing-room collage. Independent print planes open into moving type, selectable illustrative styles, a quiet explanation, the scroll-assembled edit and a held lilac invitation. The eight standard grammars and why each was unsuitable are recorded in BRIEF.md. The fingerprint registry was empty, so there were no previous rows to compare.

Signature: a moving playhead orders footage, typography and a waveform into one edit. The supplied Scrollcraft runtime is unchanged (source and copied production SHA-256 match); custom transforms use its published progress. No generated assets or external image services.

Visual review: the observed sequence was curiosity, variety, calm, order, invitation. Compared with the intended curiosity, possibility, clarity, delight, resolve, the restrained workflow provides the intended pause and the lime assembly carries the biggest change. The final invitation remains visible. The initial phone caption collided with the near print during parallax; it was moved into its own row. Reduced motion displays the resolved edit without pinned travel.

## Checks

- Production build and TypeScript passed. A pre-existing implicit-any parameter in the newly added escrow test needed an `unknown` annotation; the runtime logic was unchanged.
- Current unit suite: 19 passed, 0 failed. The earlier 32-test run preceded concurrent retirement of the demo tests.
- `scripts/verify-landing.mjs`: desktop 1440 × 1000, phone 390 × 844, compact phone 360 × 640, reduced motion and JavaScript-disabled fallback passed. Style switching, mobile navigation, expected workspace links, image loads, console errors and horizontal overflow were checked.
- Supplied Scrollcraft harness against the production server: 30 desktop, 32 phone and 29 reduced-motion samples. All three final runs reported no dead scroll. The first run could not inspect custom CSS transforms; page-local verification now reports the actual rendered matrices rather than raw progress.
- Final contact sheets were rendered with headless Chrome because FFmpeg is unavailable. Reviewed the sheets and full-size opening, middle and resolved frames. Evidence is under `.kriv/scrollcraft-{desktop,mobile,reduced}-final/`; custom layout checks are in `.kriv/landing-verification/`. Earlier failed evidence is retained separately.
- Production keyboard skip link, main anchor and protected workspace redirect passed.
- After moving the caption into document flow, the final follow-up checks sample five positions through the hero and assert that its moving print clears the caption. This supersedes the earlier hero-caption screenshots; final layout evidence is in `.kriv/landing-verification/`.

Browser viewports were tested, not a physical phone. No live Google, Neon or R2 round trip was part of this visual change. The harness has no dynamic over-video copy to grade; this page uses opaque backgrounds and static ink colours.

Local development preview: http://127.0.0.1:3100/
Production verification preview: http://127.0.0.1:3101/
