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
for (const file of ['app.mjs', 'demos.mjs', 'viz.mjs']) copyFileSync(new URL(file, root), new URL(file, out));
for (const file of ['og.png', 'favicon.svg']) copyFileSync(new URL(`static/${file}`, root), new URL(file, out));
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
console.log(`built dist/ (index.html, app.mjs, demos.mjs, viz.mjs, ${KITS.length} kits, fonts, robots.txt, sitemap.xml, llms.txt, security.txt)`);
