# Kriv connected workspace

Updated 14 December 2026 following the user's instruction to build the real connected app. The accountless proposal is superseded.

## Product layout

```text
kriv.                    Projects    Find editors                  Account

< Projects
Project title                                 Ready for review
Client name / Editor name                     You are the client

Escrow simulation - no real money
[1 Client pays / held] ------> [2 Editor receives / after approval]

Review                  Files               Brief               Activity
------------------------------------------------------------------------
Version selector                              Feedback for this version
                                              [timestamp + comment]
LARGE PLAYER: ACTUAL UPLOADED REVIEW VIDEO     saved notes
                                              addressed / open
------------------------------------------------------------------------
Next step                          Request changes     Approve version 2
```

On phones the player and notes stack vertically. Each project/tab has a stable URL. Real database data powers both participants' views; browser storage is not the project or media store.

## Working flow

1. Google sign-in creates/restores a real account and revocable database-backed session.
2. An editor publishes their own profile and portfolio URL. A client chooses that editor and creates a project.
3. Client uploads actual MP4/ZIP sources. The editor accepts the brief.
4. Client completes simulated checkout. The server verifies source storage and records test funding as held, unlocking the editor's source downloads and delivery uploads.
5. Editor works in Premiere/DaVinci/etc. and publishes a review export plus a separate clean final. Both files must be finalized and present in cloud storage. Publishing never releases payment.
6. Client reviews versions and adds persistent timestamped notes. Revisions preserve earlier versions/notes and keep test payment held.
7. Client approves the latest version. The server checks actual final size/type/ETag, then saves the approved version/final and simulated release in one database transaction.
8. Client downloads the exact approved final. The editor sees the simulated payout. No real money moves.

## Data flow

```mermaid
flowchart LR
    G[Google identity] --> S[Kriv server API]
    C[Client browser] <-->|Project, checkout simulation, notes, approval| S
    E[Editor browser] <-->|Brief acceptance, versions, feedback| S
    S <-->|Accounts, sessions, projects, uploads, notes, test ledger| N[(Existing Neon database)]
    S -->|Permission-scoped temporary links| C
    S -->|Permission-scoped temporary links| E
    C <-->|Actual source upload and permitted playback/download| R[(Private Backblaze B2 storage)]
    E <-->|Actual source download and edited uploads| R
```

## Escrow rules

- Two visible checkpoints: client payment held, then editor payout after verified final upload and client approval.
- Simulation is persisted on the real project, not a separate demo workspace. New projects explicitly use `payment_mode=simulated`.
- Only the client can fund or approve; approval names the current version. The editor cannot release payment.
- Missing/changed final objects and stale approvals fail without changing the held state. Revision requests do not pay the editor.
- Funding and approval retries are idempotent under a project row lock.
- Simulated projects cannot use live provider IDs or enqueue provider release/refund work. Real-money checkout and provider mutations are disabled.
- This follows Razorpay Route's held-settlement sequence at the application level. It is not an actual Razorpay checkout, bank settlement, or escrow account.

## Implementation

`components/workspace.tsx` contains the real project list, four project tabs, real editor directory, and checkout/approval dialogs. `lib/escrow.ts` implements the storage-verified test hold/release. `lib/review-notes.ts` persists versioned feedback. `db/schema.sql` adds records while preserving existing identities/projects. `/demo` and `/dev` redirect to `/app`; the browser-only media store and sample profiles/files have been removed.

## Connection status and limits

On 14 December the existing Neon connection and account/media/review/escrow schema passed integration checks, and the connected project/version/note query executed successfully without inserting test records. B2 is now the default storage choice because the user cannot complete R2's billing activation. Neon remains the database. The additive B2 migration records each upload's destination, completion fingerprint, and provider version. Older R2 records retain their original provider; no files are moved automatically.

The B2 adapter checks private bucket access, compares actual uploaded parts with the submitted transfer, and pins playback/approval/download to the recorded file version. Code tests cover lost completion responses, signed links, CORS merging, and approval checks. Google and B2 still need the user's credentials; an actual provider round trip cannot be claimed before setup. See [SETUP.md](../SETUP.md) for the manual account steps, production callback, and CORS helper. Production origin is `https://kriv.kriv.workers.dev`; local origin is `http://127.0.0.1:3100`.

Current media support is MP4/ZIP sources up to 2 GiB, MP4 review exports up to 200 MiB, and MP4 finals up to 2 GiB. The editor prepares a separate watermarked review export; automatic watermark processing is not implemented. Video editing stays in external software. Failed transfers can retry in the same form; refresh requires file reselection and a new transfer.
