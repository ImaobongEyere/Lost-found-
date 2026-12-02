# OwnerFound — Community Lost & Found

A web app where people report lost or found items as "claim tickets", search and
filter the board, and get items back through a verified handover.

Built with React, Vite and Tailwind CSS, with Supabase for accounts, data and
photo storage. Icons by lucide-react; map by Leaflet + OpenStreetMap.

## Features

- **Board of tickets**: every item is a claim ticket with a photo, reference
  code (`LF-2400`, …) and status stamp (Lost / Found / Returned).
- **Search & filters**: free-text search plus filters for status, category,
  location and time window, and sorting. `?q=` in the URL pre-fills the search.
- **Report an item**: a guided form for lost or found items with an optional
  photo. Photos are resized and re-encoded in the browser before upload, which
  also strips EXIF data such as GPS location.
- **Map**: when posting, the reporter searches for the place (free OpenStreetMap
  search via [Photon](https://photon.komoot.io), limited to Nigeria) and can drag
  the pin or tap the map to adjust it. Pins are stored rounded to about 100 m.
  The board map follows the current search and filters, groups nearby pins,
  opens a listing when its pin is tapped, and has a **Near me** button. Older
  listings without a pin fall back to an approximate spot for about 24 known
  place names.
- **Accounts**: email + password via Supabase Auth, required to post or claim.
- **Verified claims**:
  1. A signed-in user opens a listing and answers the reporter's verification question.
  2. The reporter sees the answer under **My listings** and approves or rejects it.
  3. Only an approved claimant can see the reporter's contact and pickup spot.
  4. After the handover, the reporter marks the item returned and the ticket closes.

## How data is protected

All rules are enforced in the database, not the browser (`supabase/migrations/`):

| Data | Who can see it |
|---|---|
| Listing (title, place, map pin, date, photo…) | Everyone |
| Reporter's contact and pickup spot | The reporter, and claimants the reporter approved |
| Verification question | Signed-in users who open a claim on an open listing |
| A claim (answer, claimant contact) | The claimant and the reporter |

Clients cannot set a listing's owner, reference code or status, approve their own
claim, or mark someone else's item returned.

## Supabase setup (one time)

1. **Make sure the project is running.** In the [Supabase dashboard](https://supabase.com/dashboard),
   open the project. If it says *Paused*, click **Restore**. If it's gone, create a
   new project and update the two `VITE_SUPABASE_*` values below.
2. **Create the tables.** Go to **SQL Editor → New query**, paste the whole of
   `supabase/migrations/0001_listings.sql` and click **Run**. Then do the same with
   `supabase/migrations/0002_item_photos.sql` (creates the photo bucket), and then
   `supabase/migrations/0003_map_coordinates.sql` (map pins; makes the pickup spot private).
   Run each file once, in order.
3. **Auth redirect.** Under **Authentication → URL Configuration**, set the Site URL
   to your live address and add `http://localhost:5173` to the redirect URLs, so
   confirmation and password-reset links work.
4. **Environment variables.** Copy the project URL and the `anon` public key from
   **Project Settings → API** into `.env` locally, and into the Vercel project's
   **Settings → Environment Variables** for the live site:

   ```
   VITE_SUPABASE_URL=https://<project-ref>.supabase.co
   VITE_SUPABASE_ANON_KEY=<anon public key>
   VITE_PAYSTACK_PUBLIC_KEY=<optional; not used yet>
   VITE_SITE_URL=<optional; defaults to https://ownerfound.vercel.app>
   ```

   The anon key is meant to be public; the database rules above are what protect
   the data. Never put the `service_role` key in this app.

   `VITE_SITE_URL` is the public address used in the SEO tags, `sitemap.xml` and
   `robots.txt` (all generated at build time by `vite.config.js`). Set it only if
   the site lives somewhere other than `https://ownerfound.vercel.app`.

## Getting started

Requires Node.js 18+.

```bash
npm install
npm run dev
```

Then open the URL Vite prints (usually http://localhost:5173).

```bash
npm run build      # outputs to dist/
npm run preview    # preview the production build locally
```

## Project structure

```
reclaim-desk/
├── index.html                  # HTML entry, SEO tags, Leaflet from CDN
├── public/                     # manifest, service worker, icons
├── supabase/migrations/        # database schema, access rules, photo bucket
└── src/
    ├── main.jsx                # React entry
    ├── App.jsx                 # UI (board, report form, claims, auth)
    ├── api.js                  # every Supabase call for listings, claims, photos
    └── supabase.js             # Supabase client
```

## Not built yet

- **Notifications**: reporters aren't emailed when a claim arrives; they check
  **My listings**. A database webhook or Edge Function could send emails.
- **Payments**: the service-charge schedule is shown but nothing is charged.
  Paystack is installed but not wired up.
- **Moderation and abuse limits**: no report-a-listing button, admin view or
  rate limiting yet.
- **Map limits**: place search and map tiles use free public OpenStreetMap services
  with fair-use limits. If traffic grows, switch tiles to a provider with a free key
  (e.g. MapTiler) and search to a paid geocoder (e.g. Google Places) in
  `src/api.js` / `addBaseLayer` in `src/App.jsx`.
