# StayManager on Turso: setup

Everything is in Turso, including **login** (sign up / sign in / password change): PGs, rooms, beds,
tenants, payments, complaints, calls, attenders, users, and the files (ID photos and payment screenshots).
Supabase is no longer used.

    Browser / app  ->  /api/... (Cloudflare Pages Function)  ->  Turso
                          checks the login token, and only ever
                          returns rows from the signed-in owner's own PGs

## 1. Create the Turso database
- Upload `stay.db` in the Turso dashboard (Create Database > Upload SQLite File).
  If it says "group not found", create a group first (or run `turso group create default`).
- Have existing Supabase rows to keep? Export each table as CSV (named `tenants.csv`, `rooms.csv`, ...),
  then run `python turso/build_db.py your_csv_folder stay.db` and upload that file instead.
  Do not export `webhook_secrets`.
- Copy the database URL (libsql://...) and create a token. Never paste the token into code or chat.

## 2. Cloudflare Pages > your project > Settings > Variables and Secrets
| Name | Value | Type |
|---|---|---|
| `TURSO_URL` | `libsql://your-db.turso.io` | Text |
| `TURSO_TOKEN` | the Turso token | **Secret** |
| `VOICE_API_KEY` | a long random string (only if the voice agent writes data) | **Secret** |

| `GEMINI_API_KEY` | free key from https://aistudio.google.com/apikey (powers the AI Assistant tab; `GROQ_API_KEY` also works) | **Secret** |
| `AUTH_SECRET` | a long random string, 32+ characters (signs login tokens) | **Secret** |

Generate one with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.
Keep it the same forever: changing it signs everyone out. You can delete `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
The `users` table is created automatically the first time someone signs up.
Then redeploy (Deployments > Retry, or push a commit).

## 3. Put these files in the repo and push
`functions/api/[[path]].js`, `server/handler.js`, `server/auth.js`, `server/errors.js`, `server/assistant.js`, `src/lib/supabase.js`, `src/lib/api.js`, `src/lib/store.jsx`, `public/sw.js`,
`.env.example`, `turso/` (migration tools). `@libsql/client` is already in package.json.

## 4. Android / iOS app
The app has no website address of its own, so before `npm run cap:sync` set in `.env.local`:
`VITE_API_BASE=https://your-site.pages.dev` (no trailing slash). The website build leaves it empty.

## 5. Voice agent (replaces the old Supabase REST calls)
Send `Authorization: Bearer <VOICE_API_KEY>`:

    POST https://your-site.pages.dev/api/voice/call
    {"property_id":"PG-UUID","caller_name":"Amit Kumar","summary":"...","intent":"bed_vacancy","sentiment":"green","duration_seconds":142}

    POST https://your-site.pages.dev/api/voice/complaint
    {"property_id":"PG-UUID","tenant_name":"Rajiv M.","message":"No hot water.","category":"Maintenance","priority":"high","kind":"complaint"}

    POST https://your-site.pages.dev/api/voice/leaving
    {"phone":"9845012345","date":"2026-10-25"}      ->  {"name":"Tenant name"} (null if no match)

Anything else the agent did with Supabase (checking free beds, bookings, visits) still needs its own endpoint.

## 6. Check it works
1. Sign in, create a PG, add a room, a tenant, record a payment. Refresh: the data is still there.
2. Sign in as a second owner: they must see none of the first owner's data.
3. Add a payment with a screenshot, add an ID photo to a tenant, then View both.
4. New calls and complaints appear within about 15 seconds (no realtime on Turso).

## Files (ID photos, payment screenshots) in Turso
- Photos are shrunk on the phone/computer before upload (longest side 1600 px, JPEG), usually 100-500 KB each.
- PDFs are stored as they are and must be 1.5 MB or smaller. Photos must end up under 1 MB after shrinking.
- File bytes live in their own `files` table (created automatically on first upload), so lists and
  dashboards never download them. Each file is only served to the owner of that PG.
- Each owner has a storage cap of 200 MB. Change it with a Cloudflare variable `FILE_QUOTA_MB` (optional).
- In demo mode, photos stay in the browser only.

## Forgot-password emails (set up once, free)
The app needs an email service to send the reset link. Pick ONE:
- **Brevo** (free, 300 emails/day, no domain needed): create an account at brevo.com, go to Senders & IP > Senders and add and verify
  your own email address, then SMTP & API > API Keys > create a key.
  Cloudflare > Pages > Settings > Variables and Secrets: add secret `BREVO_API_KEY` = the key, and variable `MAIL_FROM` = the verified email address.
- **Resend** (free, 3000 emails/month, needs your own domain): add secret `RESEND_API_KEY` and variable `MAIL_FROM` = an address on your verified domain.

Optional: variable `PUBLIC_URL` = your site, e.g. `https://staymanager.pages.dev` (otherwise the link uses the site the request came to).
Redeploy after adding them. Rules: 3 reset emails per address per hour, each link works once, and asking never reveals whether an email has an account.
Signed-in phones stay signed in after a reset until their 30-day login expires.

## Notes
- The Supabase project is no longer needed. Files uploaded earlier to Supabase Storage can't be opened any more.
- Existing Supabase users are not copied over. Sign up again, then run `turso/relink_owner.sql` to attach old data.
- "Forgot password?" on the sign-in screen emails a one-time link (valid 1 hour) to owners and attenders. See the next section to turn it on.
  If email is not set up, or an attender's email is not a real inbox, reset by hand: `node turso/reset_password.mjs <email> <new password>`
  (an owner can also set an attender's password in Settings).
- Wrong passwords are limited to 8 tries per email per 15 minutes.
- Demo mode (browser-only data) now needs `VITE_DEMO_MODE=true` in `.env.local`.
- Dates and times are stored as text; timestamps are UTC (ends in Z).
- Revoke and recreate the Turso token if it is ever shared by mistake: `turso db tokens invalidate <db>`.

## Before your first customer signs up (IMPORTANT)
- Add the Cloudflare variable `VOICE_OWNER_ID` = your own login id (Turso: `SELECT id FROM users WHERE email='you@example.com';`).
  Without it the voice agent refuses to answer once a second owner exists (it would otherwise see their PGs).
  It also limits `/api/voice/*` writes to your PGs.
- Set `AUTH_SECRET` to a long random value and keep it private.
- Files changed in this release are in the zip: nothing to migrate. Indexes and the "one tenant per bed" rule are created automatically on first load.
- Known limits: no push alerts when the app is fully closed.

## 7. Subscription: 30-day free trial, then pay by UPI + access code
Tables (`subscriptions`, `payment_claims`, `access_codes`, ...) are created automatically on first use. Add these in
Cloudflare > Pages > Settings > Variables and Secrets, then redeploy:

| Name | Value |
|---|---|
| `UPI_ID` | your UPI id that receives the money, e.g. `yourname@okhdfcbank` (required) |
| `UPI_NAME` | name shown in GPay, e.g. `StayManager` |
| `ADMIN_EMAILS` | your own login email (comma separate for more). Shows the **Payments** screen, never blocked |
| `ADMIN_WHATSAPP` | your WhatsApp number with country code, e.g. `919876543210` |
| `PLANS_JSON` | optional app plans, default `{"30":699}` = ₹699 per month (days: rupees). Add more, e.g. `{"30":699,"365":6999}` |

How it works
1. Every owner gets 30 days from sign-up. Accounts that already exist get 30 days from the day you deploy this.
2. When time is up the paywall opens and the server refuses data requests (HTTP 402), so it cannot be bypassed in the browser.
3. Owner taps the pay button (opens GPay with the amount filled in) or scans the QR, then enters the 12-digit UPI transaction ID.
4. You open the app (signed in with an `ADMIN_EMAILS` account) > the **Payments** pill (or `/#/admin`). Check the amount and
   transaction ID in your UPI app, tap **Approve**, copy the code and send it to the owner.
5. The owner enters the code. It works once, only on their account. Renewing early adds days on top of what is left.
6. Attenders (staff) keep working while the owner they work for has access.
Within 7 days of the end, owners see a "Renew" pill. Demo mode has no subscription.

### Optional add-on: AI Call Service
Owners can add it from Settings > Subscription (three monthly plans, prices include 18% GST):
Basic ₹1,770 (28 min), Intermediate ₹2,950 (75 min), Pro ₹3,540 (150 min). It is paid the same way (UPI, transaction ID, code).
Approving a payment only records that it is paid and starts a 30-day period. **You** then set up that owner's phone number and
voice agent. Settings shows the owner their minutes used in the last 30 days (from the `calls` table) and the extra-minute rate.
The add-on never blocks the app; it only shows status. To change plan prices or minutes edit `ADDON_PLANS` in `server/billing.js`.
