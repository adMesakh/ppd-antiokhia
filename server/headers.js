// Header keamanan: satu sumber untuk server (laptop + API di Vercel) dan vercel.json (file statis di CDN Vercel).
// Jalankan `node server/headers.js` setelah mengubah daftar ini untuk menyalin ke vercel.json.
const BLOB = "https://*.public.blob.vercel-storage.com";
const CSP = [
  "default-src 'self'",
  "script-src 'self'", // tanpa skrip inline/eval: menutup sebagian besar celah XSS
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com",
  `img-src 'self' data: blob: https://images.unsplash.com ${BLOB}`,
  `media-src 'self' blob: ${BLOB}`,
  "connect-src 'self'",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

// Contentsquare/Hotjar (tag 79245453604b6) dan Google Analytics 4 (G-151BQY9JNE) hanya di halaman publik
// tanpa data pribadi: landing & formulir daftar.
// Admin, scanner, halaman status, dan wallboard tetap memakai CSP ketat di atas (tanpa skrip pihak ketiga).
const CS_TAG_PAGES = ["/", "/index.html", "/daftar", "/daftar.html"];
const CSP_CS = CSP
  .replace("script-src 'self'", "script-src 'self' 'unsafe-inline' *.contentsquare.net app.contentsquare.com https://www.googletagmanager.com")
  .replace("connect-src 'self'", "connect-src 'self' *.contentsquare.net *.contentsquare.com https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com")
  .replace("img-src 'self'", "img-src 'self' *.contentsquare.net https://*.google-analytics.com https://*.googletagmanager.com")
  .replace("style-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline' app.contentsquare.com")
  .replace("font-src 'self'", "font-src 'self' *.contentsquare.net");

const SECURITY_HEADERS = {
  "Content-Security-Policy": CSP,
  "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(self), microphone=(), geolocation=(), payment=(), usb=()",
};
// Halaman yang memuat data pribadi atau khusus panitia: jangan masuk mesin pencari
const NOINDEX = ["/admin/(.*)", "/scan/(.*)", "/status.html", "/wallboard.html", "/api/(.*)"];

module.exports = { CSP, CSP_CS, CS_TAG_PAGES, SECURITY_HEADERS, NOINDEX };

if (require.main === module) {
  const fs = require("fs"), path = require("path");
  const file = path.join(__dirname, "..", "vercel.json");
  const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
  const isOurs = (h) => h.source === "/(.*)" || (h.headers.length === 1 && ["X-Robots-Tag", "Content-Security-Policy"].includes(h.headers[0].key));
  const rest = cfg.headers.filter((h) => !isOurs(h));
  cfg.headers = [
    { source: "/(.*)", headers: Object.entries(SECURITY_HEADERS).map(([key, value]) => ({ key, value })) },
    // aturan yang lebih belakang menimpa kunci header yang sama: CSP longgar khusus halaman bertag Contentsquare
    ...CS_TAG_PAGES.map((source) => ({ source, headers: [{ key: "Content-Security-Policy", value: CSP_CS }] })),
    ...NOINDEX.map((source) => ({ source, headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] })),
    ...rest,
  ];
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n");
  console.log("vercel.json diperbarui");
}
