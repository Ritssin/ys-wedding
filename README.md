# Yash & Samara · wedding album

A private, mobile-first album for guests at Yash & Samara’s celebrations (10 December 2026 in Gurugram, and 13–14 December 2026 in Chennai). Guests enter a shared code, pick the celebration, and upload photos from their phones. Everyone with the code can browse the album.

The site is one Cloudflare Worker with static assets, served at [ys.thinkhub.dev](https://ys.thinkhub.dev). Photos live in R2. Titles, names, and sort order live in D1.

## What guests can do

- Read the schedule (Mehendi at Udman Hotel, Gurugram, then Hotel Turyaa and The Royal Palms in Chennai).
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

D1 database `ys-wedding` is `6e864c94-2de9-4634-abde-0fb875fc8bda`, set as `database_id` in `wrangler.jsonc`. The Cloudflare account id stays out of the repo; Actions reads it from `CLOUDFLARE_ACCOUNT_ID`.

Create the R2 bucket once if it does not exist yet:

```bash
npx wrangler r2 bucket create ys-wedding-photos
```

## GitHub Actions secrets

`.github/workflows/deploy.yml` needs these four repository secrets. None of them belong in the repo.

| Secret | Purpose |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | API token that can deploy this Worker |
| `CLOUDFLARE_ACCOUNT_ID` | Account that owns the `thinkhub.dev` zone |
| `GUEST_CODE` | Shared guest code. Case-sensitive. Put this on the table QR. |
| `ADMIN_CODE` | Host code. Can view and delete. Must be different from the guest code. |

Create the API token from the **Edit Cloudflare Workers** template, limited to this account and the `thinkhub.dev` zone. Applying migrations and binding R2 also need **D1: Edit** and **Workers R2 Storage: Edit** if the template does not already include them.

Pick long random codes (not words from the invitation):

```bash
openssl rand -base64 18   # GUEST_CODE
openssl rand -base64 24   # ADMIN_CODE
```

Store them as GitHub Actions secrets. The workflow writes them to a temporary JSON file, passes that file to `wrangler deploy --secrets-file`, and deletes the file in the same step. It does not print the codes. Each deploy on `main` sets both secrets again, so the first deploy can create the Worker and later deploys refresh the same codes.

Print a QR code for `https://ys.thinkhub.dev/?code=YOUR_GUEST_CODE`. Do not put the admin code on the tables.

## Deploy

The first deploy is the GitHub Actions run on merge to `main`. That workflow installs, tests, typechecks, applies D1 migrations, then deploys with the guest and admin codes. Cloudflare creates the DNS record for `ys.thinkhub.dev`; the hostname must not already have a conflicting CNAME.

`npm run dry-run` (`wrangler deploy --dry-run`) builds the Worker and lists bindings without publishing.

To deploy from a machine instead, export `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`, then:

```bash
npm ci
npm test
npm run check
npx wrangler d1 migrations apply ys-wedding --remote -y
# Write GUEST_CODE and ADMIN_CODE into an untracked JSON file, then:
npx wrangler deploy --secrets-file .secrets.json
rm .secrets.json
```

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

- Mehendi
- Haldi
- Sundowner Sangeet & Dinner
- Chandan Ceremony
- Ghurchadi & Baraat
- Varmala
- Pheras
- Dinner
- Candid / Other moments

The gallery opens with a Featured row for the celebration you are viewing: pinned photos, then photos with likes, then the most colourful. A heart is one like per phone. Older photos keep a neutral colour score of 0.5 until a new upload measures one.

Uploads are limited to 30 photos at a time, 12 MB each after preparation, JPEG / PNG / WebP / GIF / HEIC only. The schedule on the home page follows the guest information card, including breakfast, lunch, the pool, transport, and the sundowner and varmala notes. The card’s assistance line says to call a number that was left blank, so the site asks guests to contact the hosts and mention the wedding instead of inventing a phone number.

## Fonts

Cormorant Garamond, Great Vibes, and Outfit are self-hosted Latin subsets under the SIL Open Font License. See `public/fonts/OFL.txt` and `public/fonts/NOTICE.txt`.
