import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// The public address of the site, used for SEO tags, the sitemap and robots.txt.
// Change it with VITE_SITE_URL (in .env or the Vercel project settings), e.g. a custom domain later.
const DEFAULT_SITE_URL = "https://ownerfound.vercel.app";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const siteUrl = (env.VITE_SITE_URL || DEFAULT_SITE_URL).trim().replace(/\/+$/, "");
  return {
    plugins: [react(), siteAddress(siteUrl)],
  };
});

// Fills __SITE_URL__ in index.html and writes robots.txt + sitemap.xml at build time,
// so the address lives in one place.
function siteAddress(url) {
  const robots = `User-agent: *\nAllow: /\n\nSitemap: ${url}/sitemap.xml\n`;
  const sitemap = () =>
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    `  <url>\n    <loc>${url}/</loc>\n    <lastmod>${new Date().toISOString().slice(0, 10)}</lastmod>\n` +
    `    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n`;

  return {
    name: "site-address",
    transformIndexHtml: (html) => html.replaceAll("__SITE_URL__", url),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === "/robots.txt") return res.setHeader("Content-Type", "text/plain").end(robots);
        if (req.url === "/sitemap.xml") return res.setHeader("Content-Type", "application/xml").end(sitemap());
        next();
      });
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "robots.txt", source: robots });
      this.emitFile({ type: "asset", fileName: "sitemap.xml", source: sitemap() });
    },
  };
}
