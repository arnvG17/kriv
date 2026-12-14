# Connect the working Kriv app

Required: a real Neon database, a Google OAuth web client, and a private Cloudflare R2 bucket. Payments are simulated inside Kriv and need no Razorpay credentials.

## Local origin

Keep the existing `DATABASE_URL` in `.env.local`. For port 3100 set:

```dotenv
APP_ORIGIN=http://127.0.0.1:3100
KRIV_PAYMENTS_ENABLED=false
KRIV_COMMISSION_BPS=1200
```

Use this exact origin consistently. `localhost`, `127.0.0.1`, and different ports are different origins. Store credentials only in the ignored environment file, never in chat or committed files.

## Google OAuth

1. Open [Google Cloud Console](https://console.cloud.google.com/auth/overview) and select or create the project for Kriv.
2. Configure Google Auth Platform/OAuth consent: app name, support email, external audience, and your client/editor test accounts while the app is in Testing. Kriv requests only identity, email, and profile scopes.
3. Go to **Clients → Create client**, choose **Web application**, and register this exact authorized redirect URI. The server-side OAuth flow does not need JavaScript origins:

```text
http://127.0.0.1:3100/api/auth/callback
```

4. Copy the client ID and secret immediately after creation (the secret may only be displayed once). Put the resulting values in `.env.local`:

```dotenv
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
```

5. Restart the app. Visit `/login` and select **Continue with Google**. First sign-in creates a real Kriv account. Sign out and test a second account for the other project role.

The app verifies state, PKCE, the identity token, verified email, and nonce. Sessions are hashed in Neon and revoked on sign-out. No password registration is needed. Project access is determined on the server from the signed-in user's ownership.

## Private R2 storage

1. Open Cloudflare's R2 dashboard. Enable R2 if necessary; the account owner completes any required account/billing step.
2. Create a bucket, for example `kriv-videos-dev`, using **Automatic location / default jurisdiction** to match the app's configured S3 endpoint. Keep public `r2.dev` access disabled and do not attach a public custom domain.
3. In R2 Overview, under **Account Details → API Tokens → Manage**, create an R2 token with **Object Read & Write** permission scoped to this bucket. Copy its **Access Key ID** and **Secret Access Key** immediately; the secret is displayed once. These are the S3 credentials the app needs.
4. Add the values to `.env.local`:

```dotenv
CLOUDFLARE_ACCOUNT_ID=
R2_PRIVATE_BUCKET=kriv-videos-dev
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
```

5. Run `npm.cmd run r2:config`. Open the bucket's **Settings → CORS Policy → Add CORS policy → JSON** and paste the generated `.kriv/r2-cors.dashboard.json`, then save. It permits your exact app origin to GET/HEAD/PUT and exposes `ETag`, which is necessary to finish multipart uploads. If a policy already exists, merge its required origins rather than discarding them.
6. Leave incomplete multipart cleanup enabled and retain completed files as long as the project needs them.

Video bytes go directly between the browser and private R2. The server reserves/completes transfers and verifies object metadata and MP4/ZIP file headers. Playback/download links are temporary and issued after project permission checks. Previously issued signed links remain usable until expiry, even after sign-out.

## Database and checks

```powershell
npm.cmd run config:check
npm.cmd run integrations:check
npm.cmd run dev -- --port 3100
```

The repeatable migration preserves existing users and projects. It adds original filenames, versioned review notes, simulated funding/release timestamps, and the approved final/version. Existing media retains its recorded provider and existing projects retain their payment mode. No sample projects are inserted.

The migration has already been applied to the current Neon database. When connecting a different database, run `npm.cmd run db:migrate` once before checking integrations.

`config:check` reports which settings are present. `integrations:check` verifies Neon/current schema and R2/CORS without printing credentials. A bucket-scoped key may not read CORS configuration; inspect it in the dashboard if so. Actual OAuth browser consent is a separate check.

## End-to-end verification

1. Editor account: sign in and save a real editor profile with its portfolio link.
2. Client account: create a project for that editor and upload actual MP4/ZIP footage.
3. Editor account: accept the brief. Client account: complete the labelled simulated checkout.
4. Editor account: download the same source, then upload a distinct review MP4 and clean-final MP4.
5. Client account: play the review, add a timestamped note, and request changes. Editor account: address notes and publish version 2.
6. Client account: approve version 2. Verify the final download and both escrow checkpoints. Refresh both accounts and confirm the same database-backed records.

No real-money provider operations are enabled. The simulation models collection, held settlement, and release after verified delivery/approval; it does not contact Razorpay, create an escrow account, or move funds. The editor supplies the review watermark; automatic video processing is not included.

## Cloudflare Worker deployment

For local Worker preview, fill `.dev.vars` separately, use `APP_ORIGIN=http://127.0.0.1:8787`, and register the corresponding Google callback and R2 CORS origin. Run `npm run cf:build`, then `npm run cf:preview`. The existing OpenNext adapter has partial Windows support; use WSL/Linux if a platform issue blocks it.

For a public deployment, use its exact HTTPS origin for `APP_ORIGIN`, Google callback registration, and storage CORS. Add the required settings through Worker Secrets/Variables. Local environment files do not provision production settings. Keep real-money payments disabled.
