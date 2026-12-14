# Connect Kriv

Kriv uses three separate services:

| Service | What it stores or does |
| --- | --- |
| Neon | Existing database: accounts, projects, comments, file records, simulated payments |
| Google | Real sign-in |
| Backblaze B2 | Actual uploaded videos and ZIP files in a private bucket |

Keep the existing Neon connection. B2 replaces R2 for new file transfers. Payments remain simulated and require no Razorpay credentials.

Production website: **https://kriv.kriv.workers.dev**.

## 1. Create the B2 bucket

1. [Sign up for Backblaze B2 Cloud Storage](https://www.backblaze.com/sign-up/cloud-storage), verify your email, and open the B2 console. Choose **B2 Cloud Storage**, rather than the Computer Backup product.
2. Go to **Buckets > Create a Bucket**. Choose a unique name such as `kriv-media-yourname` and set **Files in Bucket: Private**. Leave Object Lock disabled. Keep all file versions; do not add a lifecycle rule that deletes project files or old versions.
3. Open the bucket details and copy the **S3 Endpoint**, for example `s3.us-west-004.backblazeb2.com`. Copy your actual endpoint; its region must match the account. Do not use a file download URL or a Neon URL.
4. Go to **Application Keys > Add a New Application Key**. Name it `kriv-media`, allow access only to the new bucket, and choose **Read and Write**. Leave the file prefix empty. The app does not need List All Bucket Names.
5. Save the resulting **keyID** and **applicationKey** privately. The application key is displayed only once. Use this scoped application key, rather than your account password or master key.

Backblaze advertises no-credit-card signup and the first 10 GB free. Keep test files small and check [current usage limits and pricing](https://www.backblaze.com/cloud-storage/pricing). Private buckets are required for this app; first-time public buckets have additional payment requirements. See [Backblaze's setup guide](https://www.backblaze.com/docs/en/cloud-storage-get-started-with-a-backblaze-integration).

## 2. Add the B2 settings

In the project's ignored `.env.local`, keep `DATABASE_URL` and add:

```dotenv
APP_ORIGIN=http://127.0.0.1:3100
MEDIA_STORAGE_PROVIDER=b2
B2_ENDPOINT=https://s3.YOUR-REGION.backblazeb2.com
B2_BUCKET=YOUR-BUCKET-NAME
B2_KEY_ID=YOUR-KEY-ID
B2_APPLICATION_KEY=YOUR-APPLICATION-KEY
KRIV_PAYMENTS_ENABLED=false
KRIV_COMMISSION_BPS=1200
```

Replace the placeholders with your own values. Never put credentials in chat, committed files, or `NEXT_PUBLIC_` variables.

For the deployed website, open **Cloudflare > Workers & Pages > kriv > Settings > Variables and Secrets**. Keep the existing `DATABASE_URL`. Add the four `B2_...` values above; store the key ID and application key as Secrets. Set `MEDIA_STORAGE_PROVIDER=b2` and `APP_ORIGIN=https://kriv.kriv.workers.dev`. Save/deploy the Worker settings. Local `.env.local` values do not configure the deployed Worker.

## 3. Allow browser transfers with CORS

After filling the B2 settings in `.env.local`, run this from the project directory:

```powershell
npm.cmd run storage:config -- --apply --origin=https://kriv.kriv.workers.dev
```

This reads the existing bucket CORS policy and merges the production origin, preserving other rules and origins. It permits GET/HEAD/PUT and exposes `ETag` for multipart completion. If reading the policy is denied, the command stops without replacing it; check the application's bucket permissions.

For local development, also run:

```powershell
npm.cmd run storage:config -- --apply --origin=http://127.0.0.1:3100
```

Without `--apply`, the command only generates `.kriv/storage-cors.s3.json` and `.kriv/b2-cors.json`. These ignored files contain policy settings, not credentials. The B2 JSON uses Backblaze's native CORS format; the S3 JSON is for the S3 API. Do not paste an R2 dashboard policy into B2.

Keep the bucket private. Files move directly between the browser and B2 using short-lived signed URLs. Kriv verifies provider-listed upload parts, actual file size/type/header, and reservation metadata. Neon records the B2 file version; playback, approval, and final downloads use that recorded version. Do not delete recorded versions from the bucket.

## 4. Set up Google sign-in

1. Open [Google Cloud Console](https://console.cloud.google.com/auth/overview) and create/select the Kriv project. Google OAuth does not require enabling a paid storage service.
2. Configure Google Auth Platform: app name, support email, and external audience. While in Testing, add both the client and editor Google accounts as test users. Kriv requests identity, email, and profile scopes.
3. Go to **Clients > Create client > Web application**. Register these exact authorized redirect URIs:

```text
https://kriv.kriv.workers.dev/api/auth/callback
http://127.0.0.1:3100/api/auth/callback
```

4. Save the client ID and secret privately. Add them to `.env.local` for local use and to the deployed Worker's Variables and Secrets for production:

```dotenv
GOOGLE_OAUTH_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=
```

5. Save/deploy the Worker settings, then visit `https://kriv.kriv.workers.dev/login` and choose **Continue with Google**. First sign-in creates a real Kriv account in Neon. Test a second account for the other project participant. Publish the Google app to its intended audience before opening sign-in beyond test users.

Use exact origins: `localhost`, `127.0.0.1`, different ports, and HTTPS are different origins. The server-side OAuth flow does not require JavaScript origins. Sessions are verified, hashed in Neon, and revoked on sign-out.

## 5. Verify the connection

```powershell
npm.cmd run db:migrate
npm.cmd run config:check
npm.cmd run integrations:check
npm.cmd run dev -- --port 3100
```

The repeatable migration preserves existing data and adds storage destination/version records. No sample projects are inserted. Run it when connecting a different database or pulling a schema change.

`config:check` checks whether settings are present. `integrations:check` contacts Neon, checks the current schema, verifies B2 bucket access/privacy, and checks CORS for the local `APP_ORIGIN`. It never prints credentials. These scripts read local settings; separately verify production login and file transfer after configuring the Worker. A passing unit test does not validate a real provider account.

Use two accounts for the full exchange:

1. Editor signs in and publishes a real editor profile and portfolio link.
2. Client creates a project and uploads actual MP4/ZIP footage.
3. Editor accepts; client completes the labelled simulated checkout. Test payment becomes held.
4. Editor downloads the footage, edits externally, and uploads a review MP4 plus a distinct clean final MP4.
5. Client plays the review and adds timestamped feedback. Revisions retain their own versions and comments.
6. Client approves the latest version. Kriv verifies its stored final, records simulated release, and unlocks that final's download. Refresh both accounts to confirm persistent records.

No real money moves. The editor prepares the review watermark; automatic video processing is not included. Sources and finals allow up to 2 GiB per file; review exports allow up to 200 MiB. Start with a small browser-compatible H.264/AAC MP4. Signed links remain usable until expiry, including after sign-out.

## Worker preview and older R2 files

For local Worker preview, fill ignored `.dev.vars` separately, use `APP_ORIGIN=http://127.0.0.1:8787`, and register that Google callback and storage CORS origin. Run `npm.cmd run cf:build`, then `npm.cmd run cf:preview`. The existing OpenNext adapter has partial Windows support; use WSL/Linux if a platform issue blocks it.

Older file records retain their provider. If you already have R2 files, keep the original R2 credentials available to read them. Switching the active provider does not copy objects or reinterpret old file records. New uploads record their provider, bucket, endpoint, and verified file version. To deliberately keep using R2, set `MEDIA_STORAGE_PROVIDER=r2` and supply the existing `CLOUDFLARE_ACCOUNT_ID`, `R2_PRIVATE_BUCKET`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY` settings.
