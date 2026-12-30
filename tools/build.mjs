// Builds dist/ for a static host (honestykits.com): wraps src/page.html in a full
// HTML document and copies the modules next to it. No bundler, no deps.
//
// The live site serves everything itself, so it makes no third-party requests:
// - Each kit's published files are copied from node_modules (installed by
//   `npm ci` from the lockfile, so byte-identical to the npm tarball) into
//   kits/<kit>@<version>/. The page loads those instead of a CDN.
// - The two fonts are vendored in static/fonts/ (see tools/vendor-fonts.mjs).
// - A Content-Security-Policy lets the page load only its own files and send
//   nothing anywhere (connect-src 'none', form-action 'none').
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, readdirSync, rmSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { GROUPS, KITS } from '../demos.mjs';

const root = new URL('../', import.meta.url);
// HONESTY_KITS_OUT (an absolute path) lets a test build somewhere other than dist/.
const out = process.env.HONESTY_KITS_OUT ? pathToFileURL(`${process.env.HONESTY_KITS_OUT.replace(/\/?$/, '/')}`) : new URL('dist/', root);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
let page = readFileSync(new URL('src/page.html', root), 'utf8');

// Kits: copy every published .js (and source map) of the exact tested version.
function copyTree(from, to) {
  mkdirSync(to, { recursive: true });
  for (const entry of readdirSync(from, { withFileTypes: true })) {
    if (entry.isDirectory()) copyTree(new URL(`${entry.name}/`, from), new URL(`${entry.name}/`, to));
    else if (/\.js(\.map)?$/.test(entry.name)) copyFileSync(new URL(entry.name, from), new URL(entry.name, to));
  }
}
const kitDir = (kit) => `kits/${kit.id}@${kit.version}/`;
for (const kit of KITS) {
  const installed = new URL(`node_modules/${kit.id}/`, root);
  const { version } = JSON.parse(readFileSync(new URL('package.json', installed), 'utf8'));
  if (version !== kit.version) throw new Error(`${kit.id}: demos.mjs pins ${kit.version} but ${version} is installed (run npm ci)`);
  copyTree(new URL('dist/', installed), new URL(kitDir(kit), out));
}
// Preload the playground shell. The active check imports its kit on demand.
const preload = ['app.mjs', 'demos.mjs', 'viz.mjs']
  .map((href) => `<link rel="modulepreload" href="./${href}">`).join('\n');

const fontCss = readFileSync(new URL('static/fonts/fonts.css', root), 'utf8');
const fonts = [...fontCss.matchAll(/url\(fonts\/([^)]*)\)/g)].map((match) => match[1]);
const fontPreload = fonts.map((file) => `<link rel="preload" href="./fonts/${file}" as="font" type="font/woff2" crossorigin>`).join('\n');
mkdirSync(new URL('fonts/', out), { recursive: true });
for (const file of [...fonts, 'OFL-InstrumentSans.txt', 'OFL-SourceSerif4.txt']) {
  copyFileSync(new URL(`static/fonts/${file}`, root), new URL(`fonts/${file}`, out));
}

const csp = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
// The page fragment starts with its title, meta description and stylesheet. Move that into <head> so crawlers read the metadata.
const split = page.indexOf('</style>') + '</style>'.length;
if (split < '</style>'.length) throw new Error('src/page.html has no </style>');
const headPart = page.slice(0, split);
const bodyPart = page.slice(split);
const site = 'https://honestykits.com/';
const jsonLd = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name: 'Honesty Kits',
  url: site,
  description: `Small, dependency-free TypeScript checks for the claims an AI product makes. Try all ${KITS.length} kits in your browser.`,
  applicationCategory: 'DeveloperApplication',
  operatingSystem: 'Any',
  isAccessibleForFree: true,
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
  license: 'https://opensource.org/licenses/MIT',
  sameAs: ['https://github.com/lkopietz3-byte/honesty-kits', 'https://www.npmjs.com/package/honesty-mcp'],
});
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${csp}">
${fontPreload}
${preload}
<meta property="og:title" content="Can your AI back that up? Honesty Kits">
<meta property="og:type" content="website">
<meta property="og:url" content="https://honestykits.com/">
<meta property="og:image" content="https://honestykits.com/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="An AI answer checked against its source: the total is in the source, the 45-day payment term is not.">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Can your AI back that up? Honesty Kits">
<meta name="twitter:description" content="Catch the numbers, citations and accuracy claims your AI can't back up. Free, open-source checks that run in your browser.">
<meta name="twitter:image" content="https://honestykits.com/og.png">
<link rel="icon" href="favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" sizes="180x180" href="apple-touch-icon.png">
<link rel="canonical" href="https://honestykits.com/">
<script type="application/ld+json">${jsonLd}</script>
<style>${fontCss}</style>
${headPart}
<meta property="og:description" content="Catch the numbers, citations and accuracy claims your AI can't back up. Free, open-source checks that run in your browser.">
<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>
</head>
<body>
${bodyPart}
</body>
</html>
`;
writeFileSync(new URL('index.html', out), html);
const brandIconSvg = readFileSync(new URL('static/favicon.svg', root), 'utf8')
  .replace('<svg ', '<svg aria-hidden="true" width="24" height="24" ');
const fontCssRoot = fontCss.replaceAll('url(fonts/', 'url(/fonts/');
const fontPreloadRoot = fonts.map((file) => `<link rel="preload" href="/fonts/${file}" as="font" type="font/woff2" crossorigin>`).join('\n');
const notFoundHtml = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="robots" content="noindex">
${fontPreloadRoot}
<title>Page not found | Honesty Kits</title>
<meta name="description" content="The requested page was not found on Honesty Kits.">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png">
<style>${fontCssRoot}</style>
<style>
:root {
  color-scheme: light;
  --desk: #edf2f7;
  --paper: #fcfdff;
  --inset: #f1f5fa;
  --ink: #172a40;
  --muted: #475a70;
  --hairline: #d0dbe7;
  --edge: #bac9d9;
  --accent: #244f7d;
  --focus: #215bb7;
  --shadow: #253f6110;
  --sans: "Instrument Sans", "Instrument Sans Fallback", Arial, sans-serif;
  --serif: "Source Serif 4", "Source Serif 4 Fallback", Georgia, serif;
  padding-top: env(safe-area-inset-top, 0px);
  padding-bottom: env(safe-area-inset-bottom, 0px);
}
@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
    --desk: #111b29;
    --paper: #192638;
    --inset: #202f43;
    --ink: #edf3fb;
    --muted: #b4c3d6;
    --hairline: #394b62;
    --edge: #536980;
    --accent: #adcef5;
    --focus: #a0caff;
    --shadow: #060d1880;
  }
}
*, *::before, *::after { box-sizing: border-box; }
body { margin: 0; min-height: 100svh; display: flex; flex-direction: column; background: var(--desk); color: var(--ink); font: 15px/1.55 var(--sans); }
a { color: var(--accent); text-underline-offset: 0.2em; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.top { border-bottom: 1px solid var(--edge); }
.wrap { width: min(760px, calc(100% - 40px)); margin-inline: auto; }
.top .wrap { min-height: 55px; display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.brand { display: inline-flex; align-items: center; gap: 9px; font-size: 17px; font-weight: 700; letter-spacing: -0.025em; color: var(--ink); text-decoration: none; }
.brand svg { width: 24px; height: 24px; display: block; flex: none; }
main { flex: 1; display: grid; place-items: center; padding: 48px 0; }
.card { background: var(--paper); border: 1px solid var(--hairline); border-radius: 14px; padding: clamp(24px, 5vw, 40px); box-shadow: 0 10px 30px var(--shadow); }
.code { margin: 0 0 8px; font-size: 12px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
h1 { margin: 0 0 12px; font: 600 clamp(26px, 4vw, 34px)/1.18 var(--serif); letter-spacing: -0.015em; }
p { margin: 0 0 22px; color: var(--muted); max-width: 54ch; }
.actions { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; }
.btn { display: inline-flex; align-items: center; justify-content: center; padding: 10px 16px; border-radius: 8px; border: 1px solid var(--accent); background: var(--accent); color: var(--paper); font-weight: 600; text-decoration: none; }
.btn:hover { opacity: 0.92; }
.link { font-weight: 600; }
</style>
</head>
<body>
<header class="top">
  <div class="wrap">
    <a class="brand" href="${site}">${brandIconSvg}<span>Honesty Kits</span></a>
  </div>
</header>
<main>
  <div class="wrap">
    <section class="card" aria-labelledby="not-found-title">
      <p class="code">Error 404</p>
      <h1 id="not-found-title">Page not found.</h1>
      <p>That address does not exist on Honesty Kits. Return to the interactive playground to run any check in your browser, or send a note if a link brought you here.</p>
      <div class="actions">
        <a class="btn" href="${site}">Open Honesty Kits</a>
        <a class="link" href="mailto:hello@honestykits.com">hello@honestykits.com</a>
        <a class="link" href="https://github.com/lkopietz3-byte/honesty-kits">GitHub</a>
      </div>
    </section>
  </div>
</main>
</body>
</html>
`;
writeFileSync(new URL('404.html', out), notFoundHtml);
for (const file of ['app.mjs', 'demos.mjs', 'viz.mjs']) copyFileSync(new URL(file, root), new URL(file, out));
for (const file of ['og.png', 'favicon.svg', 'apple-touch-icon.png']) copyFileSync(new URL(`static/${file}`, root), new URL(file, out));
mkdirSync(new URL('.well-known/', out), { recursive: true });
copyFileSync(new URL('static/.well-known/security.txt', root), new URL('.well-known/security.txt', out));
writeFileSync(new URL('.nojekyll', out), '');
writeFileSync(new URL('robots.txt', out), `User-agent: *\nAllow: /\n\nSitemap: ${site}sitemap.xml\n`);
writeFileSync(new URL('sitemap.xml', out), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${site}</loc></url>\n</urlset>\n`);
const llmsLines = [
  '# Honesty Kits',
  '',
  `> Small, dependency-free TypeScript checks for the claims an AI product makes. Try all ${KITS.length} kits in your browser at ${site} with no third-party network requests.`,
  '',
  `Live playground: ${site}`,
  'Source repository: https://github.com/lkopietz3-byte/honesty-kits',
  'MCP server: https://www.npmjs.com/package/honesty-mcp',
  '',
  ...GROUPS.flatMap((group) => [
    `## ${group}`,
    ...KITS.filter((kit) => kit.group === group).map((kit) => `- [${kit.id}@${kit.version}](${site}#${kit.id}): ${kit.question} Limit: ${kit.limit}`),
    '',
  ]),
  'Contact: hello@honestykits.com',
  'Security: security@honestykits.com',
  '',
];
writeFileSync(new URL('llms.txt', out), llmsLines.join('\n'));
console.log(`built dist/ (index.html, 404.html, app.mjs, demos.mjs, viz.mjs, ${KITS.length} kits, fonts, robots.txt, sitemap.xml, llms.txt, security.txt)`);
