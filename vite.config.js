import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

// The public address of the site, used for SEO tags, the sitemap and robots.txt.
// Change it with VITE_SITE_URL (in .env or the Vercel project settings), e.g. a custom domain later.
const DEFAULT_SITE_URL = "https://ownerfound.vercel.app";

// Pages built alongside the app. The legal pages are plain HTML so they load fast and work
// without JavaScript (Google Play links to them).
const PAGES = ["index.html", "privacy.html", "terms.html", "delete-account.html"];

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const site = {
    url: (env.VITE_SITE_URL || DEFAULT_SITE_URL).trim().replace(/\/+$/, ""),
    // Shown on the privacy, terms and account-deletion pages, and in the Account window.
    contactEmail: (env.VITE_CONTACT_EMAIL || "").trim(),
    // Android app (Trusted Web Activity) that may open this site full-screen. Both come from
    // Play Console once the app exists; until then no assetlinks.json is published.
    androidPackage: (env.VITE_ANDROID_PACKAGE || "").trim(),
    androidSha256: (env.VITE_ANDROID_SHA256 || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean),
  };
  return {
    plugins: [react(), siteFiles(site)],
    build: {
      rollupOptions: { input: Object.fromEntries(PAGES.map((p) => [p.replace(".html", ""), resolve(__dirname, p)])) },
    },
  };
});

// Fills __SITE_URL__ / __CONTACT_EMAIL__ in the HTML pages and writes robots.txt, sitemap.xml
// and (when configured) .well-known/assetlinks.json, so each setting lives in one place.
function siteFiles({ url, contactEmail, androidPackage, androidSha256 }) {
  const email = contactEmail || "(contact email not set: add VITE_CONTACT_EMAIL)";
  const robots = `User-agent: *\nAllow: /\n\nSitemap: ${url}/sitemap.xml\n`;
  const sitemap = () => {
    const day = new Date().toISOString().slice(0, 10);
    const entry = (path, freq, priority) =>
      `  <url>\n    <loc>${url}${path}</loc>\n    <lastmod>${day}</lastmod>\n` +
      `    <changefreq>${freq}</changefreq>\n    <priority>${priority}</priority>\n  </url>\n`;
    return (
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
      entry("/", "daily", "1.0") + entry("/privacy.html", "yearly", "0.3") + entry("/terms.html", "yearly", "0.3") +
      `</urlset>\n`
    );
  };
  const assetlinks =
    androidPackage && androidSha256.length
      ? JSON.stringify(
          [{
            relation: ["delegate_permission/common.handle_all_urls"],
            target: { namespace: "android_app", package_name: androidPackage, sha256_cert_fingerprints: androidSha256 },
          }],
          null,
          2
        ) + "\n"
      : null;

  const files = {
    "/robots.txt": ["text/plain", () => robots],
    "/sitemap.xml": ["application/xml", sitemap],
    ...(assetlinks && { "/.well-known/assetlinks.json": ["application/json", () => assetlinks] }),
  };

  return {
    name: "site-files",
    transformIndexHtml: (html) => html.replaceAll("__SITE_URL__", url).replaceAll("__CONTACT_EMAIL__", email),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const f = files[req.url];
        if (!f) return next();
        res.setHeader("Content-Type", f[0]);
        res.end(f[1]());
      });
    },
    buildStart() {
      if (!contactEmail) this.warn("VITE_CONTACT_EMAIL is not set; the privacy and terms pages need a contact email.");
      if (!assetlinks) this.warn("VITE_ANDROID_PACKAGE / VITE_ANDROID_SHA256 not set; no assetlinks.json (fine until the Play app exists).");
    },
    generateBundle() {
      for (const [path, [, body]] of Object.entries(files)) {
        this.emitFile({ type: "asset", fileName: path.slice(1), source: body() });
      }
    },
  };
}
