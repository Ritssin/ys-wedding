# Yash & Samara · wedding album

A private, mobile-first album for guests at Yash & Samara’s wedding (13–14 December 2026, Chennai). Guests enter a shared code, pick the celebration, and upload photos from their phones. Everyone with the code can browse the album.

The site is one Cloudflare Worker with static assets, served at [ys.thinkhub.dev](https://ys.thinkhub.dev). Photos live in R2. Titles, names, and sort order live in D1.

## What guests can do

- Read the weekend schedule (Hotel Turyaa and The Royal Palms).
- Choose a celebration, select several photos or take one, and optionally add their name.
- Large photos are resized on the phone (long edge about 2560px, JPEG quality 0.86) before upload. Smaller JPEGs are sent as-is. HEIC photos are converted when the phone can decode them, and uploaded as HEIC when it cannot.
- Browse each celebration newest-first, open a photo, and download it.
- Open the album from a table card: `https://ys.thinkhub.dev/?code=YOUR_GUEST_CODE`. The code is removed from the address bar and remembered in a cookie for 90 days.

An admin code, entered in the same field, shows a Host mark and can remove photos.

## Cloudflare resources

| Resource | Name | Binding |
| --- | --- | --- |
| Worker | `ys-wedding` | |
| Custom domain | `ys.thinkhub.dev` | route `custom_domain: true` on the `thinkhub.dev` zone |
| R2 bucket | `ys-wedding-photos` | `PHOTOS` |
| D1 database | `ys-wedding` | `DB` |

`database_id` in `wrangler.jsonc` is a placeholder (`00000000-0000-0000-0000-000000000000`). Replace it with the id printed by `wrangler d1 create` before the first remote deploy.

Worker secrets (not in git):

| Secret | Purpose |
| --- | --- |
| `GUEST_CODE` | Shared guest code. Case-sensitive. Put this on the table QR. |
| `ADMIN_CODE` | Host code. Can view and delete. Must be different from the guest code. |

GitHub Actions secrets, used only by `.github/workflows/deploy.yml`:

| Secret | Purpose |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | API token that can deploy this Worker |
| `CLOUDFLARE_ACCOUNT_ID` | Account that owns the `thinkhub.dev` zone |

The account ID is on the Cloudflare dashboard overview, in the right-hand column. Create the API token from the **Edit Cloudflare Workers** template, limited to this account and the `thinkhub.dev` zone. Creating the bucket, creating the database, and applying migrations also need **Workers R2 Storage: Edit** and **D1: Edit** on that account. Add those permissions if the template does not already include them.

## First-time setup

From this directory, logged into the right account (`npx wrangler login` or the API token env vars above):

```bash
npx wrangler r2 bucket create ys-wedding-photos
npx wrangler d1 create ys-wedding
```

Copy the `database_id` from the create command into `wrangler.jsonc`, then apply the schema:

```bash
npx wrangler d1 migrations apply ys-wedding --remote -y
```

Pick long random codes (not words from the invitation):

```bash
openssl rand -base64 18   # guest
openssl rand -base64 24   # admin
```

The Worker does not exist yet, so secrets cannot be stored ahead of the first upload. Put both in a file that is not committed and deploy once:

```bash
cat > .secrets.env <<'EOF'
GUEST_CODE=paste-the-guest-code
ADMIN_CODE=paste-the-admin-code
EOF
npx wrangler deploy --secrets-file .secrets.env
rm .secrets.env
```

That deploy publishes the Worker, attaches `ys.thinkhub.dev` (Cloudflare creates the DNS record; the hostname must not already have a conflicting CNAME), and stores both secrets. Later deploys keep the secrets even when they are not sent again.

Change a code later with:

```bash
npx wrangler secret put GUEST_CODE
npx wrangler secret put ADMIN_CODE
```

Print a QR code for `https://ys.thinkhub.dev/?code=YOUR_GUEST_CODE`. Do not put the admin code on the tables.

## Deploying after that

Pushes to `main` run `.github/workflows/deploy.yml`: install, test, typecheck, apply D1 migrations, then `npx wrangler deploy`. The workflow reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from GitHub Actions secrets.

Manual deploy from a machine that already has the token and account id in the environment:

```bash
npm ci
npm test
npm run check
npx wrangler d1 migrations apply ys-wedding --remote -y
npx wrangler deploy
```

`npm run dry-run` (`wrangler deploy --dry-run`) builds the Worker and lists bindings without publishing.

## Local development

```bash
npm ci
cp .dev.vars.example .dev.vars   # then edit the two codes
npx wrangler d1 migrations apply ys-wedding --local -y
npm run dev
```

Open http://127.0.0.1:8787 and enter the guest code from `.dev.vars`. Local R2 and D1 stay in `.wrangler/` and are not the live album.

## Album sections

Photos are grouped into:

- Haldi
- Sundowner Sangeet & Dinner
- Chandan Ceremony
- Ghurchadi & Baraat
- Varmala
- Pheras
- Dinner
- Candid / Other moments

Uploads are limited to 30 photos at a time, 12 MB each after preparation, JPEG / PNG / WebP / GIF / HEIC only. The schedule on the home page follows the guest information card, including breakfast, lunch, the pool, transport, and the sundowner and varmala notes. The card’s assistance line says to call a number that was left blank, so the site asks guests to contact the hosts and mention the wedding instead of inventing a phone number.

## Fonts

Cormorant Garamond, Great Vibes, and Outfit are self-hosted Latin subsets under the SIL Open Font License. See `public/fonts/OFL.txt` and `public/fonts/NOTICE.txt`.
