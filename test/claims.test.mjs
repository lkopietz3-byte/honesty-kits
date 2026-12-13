// Public claims: every count, license, privacy and provenance sentence in the
// README, the page and the generated metadata must match the source. Counts are
// derived (KITS, presets, the installed kit packages, and the honesty-mcp source
// when it is on disk); nothing here hard-codes a number. If someone edits a
// sentence so it drifts from the code, or adds a count this file cannot place,
// the test fails.
//
// honesty-mcp lives in a separate repository. Its checks need that source: set
// HONESTY_MCP_DIR, or keep it next to this repo (../honesty-mcp) or at
// ~/honesty-mcp. When it is not found those checks are skipped, not passed
// (see the skip messages), so CI without the sibling repo does not enforce them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { KITS, GROUPS } from '../demos.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (file) => readFileSync(path.join(root, file), 'utf8');

// ------------------------------------------------------------------ derived facts
const KIT_IDS = KITS.map((k) => k.id);
const EXAMPLES = KITS.reduce((n, k) => n + k.presets.length, 0);

export function findMcpDir(env = process.env, candidates = [path.join(root, '../honesty-mcp'), path.join(homedir(), 'honesty-mcp')]) {
  if (env.HONESTY_MCP_DIR) return env.HONESTY_MCP_DIR;
  const hasCheckout = (dir) => existsSync(path.join(dir, 'src/server.ts')) && existsSync(path.join(dir, 'package.json'));
  const isCompatible = (dir) => hasCheckout(dir) && existsSync(path.join(dir, 'src/lib/codeExec.ts'));
  return candidates.find(isCompatible) ?? candidates.find(hasCheckout);
}
const MCP_DIR = findMcpDir();
const mcpSkip = MCP_DIR ? false : 'honesty-mcp source not found (set HONESTY_MCP_DIR); NOT_RUN';

function assertCompatibleMcpDir(dir) {
  assert.ok(
    existsSync(path.join(dir, 'src/server.ts')) && existsSync(path.join(dir, 'package.json')),
    `honesty-mcp source at ${dir} is missing src/server.ts or package.json (check HONESTY_MCP_DIR)`
  );
  const codeExecPath = path.join(dir, 'src/lib/codeExec.ts');
  assert.ok(
    existsSync(codeExecPath),
    `Incompatible honesty-mcp source at ${dir}: missing src/lib/codeExec.ts (update checkout or set HONESTY_MCP_DIR)`
  );
  return codeExecPath;
}

/**
 * Whether honesty-mcp runs caller code when its environment variable is not set: its own
 * isCodeExecEnabled, called with an empty environment, from its source (Node strips the types).
 */
async function codeExecByDefault(dir) {
  const codeExecPath = assertCompatibleMcpDir(dir);
  const { isCodeExecEnabled } = await import(pathToFileURL(codeExecPath).href);
  const on = isCodeExecEnabled({});
  assert.equal(typeof on, 'boolean', 'isCodeExecEnabled({}) returns a boolean');
  return on;
}
const MCP_COMPATIBLE = Boolean(
  MCP_DIR &&
  existsSync(path.join(MCP_DIR, 'src/server.ts')) &&
  existsSync(path.join(MCP_DIR, 'package.json')) &&
  existsSync(path.join(MCP_DIR, 'src/lib/codeExec.ts'))
);
const MCP_CODE_EXEC_DEFAULT = MCP_COMPATIBLE ? await codeExecByDefault(MCP_DIR) : undefined;

/** What the honesty-mcp source says it registers and which of our kits it wraps. */
function mcpFacts(dir = MCP_DIR, codeExecOn = MCP_CODE_EXEC_DEFAULT) {
  const server = readFileSync(path.join(dir, 'src/server.ts'), 'utf8');
  const toolFiles = [...server.matchAll(/from "\.\/tools\/([A-Za-z]+)\.js"/g)].map((m) => m[1]);
  const tools = new Set();
  const kitsInSource = new Set();
  // A tool file that returns before registering anything while code execution is off
  // adds its kit only with the switch on; every other file's kits are in the default list.
  // Whether the switch is on with no setting comes from honesty-mcp itself (codeExecOn).
  const kitsByDefault = new Set();
  for (const file of toolFiles) {
    const src = readFileSync(path.join(dir, `src/tools/${file}.ts`), 'utf8');
    const gated = /if\s*\(\s*!isCodeExecEnabled\(\)\s*\)\s*return\s*;/.test(src);
    for (const m of src.matchAll(/registerTool\(\s*"([a-z_]+)"/g)) tools.add(m[1]);
    for (const id of KIT_IDS) {
      if (!new RegExp(`["']${id}["']`).test(src)) continue;
      kitsInSource.add(id);
      if (!gated || codeExecOn) kitsByDefault.add(id);
    }
  }
  const deps = Object.keys(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')).dependencies ?? {});
  const kitsInDeps = KIT_IDS.filter((id) => deps.includes(id));
  return { tools: [...tools], kitsInSource: [...kitsInSource].sort(), kitsInDeps: kitsInDeps.sort(), kitsByDefault: [...kitsByDefault].sort() };
}

// ------------------------------------------------------------------ text surfaces
const WORDS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20 };
const toNumber = (w) => (/^\d+$/.test(w) ? Number(w) : WORDS[w.toLowerCase()]);

/** Plain text of an HTML document: no styles, scripts or tags; entities for the few we use. */
function htmlText(html) {
  return html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<script(?![^>]*ld\+json)[\s\S]*?<\/script>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}
const metaContent = (html, attr, name) => html.match(new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`))?.[1] ?? '';

/**
 * Build into a scratch directory so this file never races build.test.mjs, which
 * owns dist/. Returns the built index.html.
 */
function buildScratch() {
  const out = mkdtempSync(path.join(tmpdir(), 'honesty-kits-claims-'));
  try {
    execFileSync(process.execPath, ['tools/build.mjs'], { cwd: root, stdio: 'pipe', env: { ...process.env, HONESTY_KITS_OUT: out } });
    return {
      html: readFileSync(path.join(out, 'index.html'), 'utf8'),
      llms: readFileSync(path.join(out, 'llms.txt'), 'utf8'),
    };
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}
const { html: built, llms: builtLlms } = buildScratch();
const jsonLd = JSON.parse(built.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);

/** Every file whose sentences the public can read, as [name, text]. */
const SURFACES = [
  ['README.md', read('README.md')],
  ['src/page.html', htmlText(read('src/page.html')) + metaContent(read('src/page.html'), 'name', 'description')],
  ['built index.html (visible text)', htmlText(built)],
  ['built JSON-LD description', jsonLd.description],
  ['built og:description', metaContent(built, 'property', 'og:description')],
  ['built llms.txt', builtLlms],
  ['app.mjs', read('app.mjs')],
  ['demos.mjs (comments and kit copy)', read('demos.mjs')],
];

// ------------------------------------------------------------------ count phrases
// A count phrase is "<number> [of the|these [<number>]] <kits|examples|presets|packages|tools>",
// a pronoun count ("eleven of them", "the other two (", "three ES modules"), or any other
// spelled-out number in the prose. Each is checked against a derived value; one this file
// cannot place fails, so a new number cannot slip into the copy untested.
const COUNT = /\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b(\s+of\s+(?:the|these|those))?\s+(?:(\d+)\s+)?(kits|examples|presets|packages|tools)\b/gi;

const NUM = '(\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)';
const PRONOUN = new RegExp(`\\b${NUM}\\s+of\\s+(?:them|those|these)\\b`, 'gi');
const OTHER_TWO = new RegExp(`\\bthe other ${NUM}\\s*\\(`, 'gi');
const MODULES = new RegExp(`\\b${NUM}\\s+ES modules\\b`, 'gi');
// "Its tools cover ten kits by default and eleven with its code-execution switch on."
const SWITCH_ON = new RegExp(`\\b${NUM}\\s+with its code-execution switch on\\b`, 'gi');
const SPELLED = /\b(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/gi;

function countClaims(text) {
  const claims = [];
  for (const m of text.matchAll(PRONOUN)) {
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 40);
    const before = text.slice(Math.max(0, m.index - 120), m.index);
    const kind = /^\s+run the check/.test(after) ? 'mcp-checking'
      : /^\s+hand you starter code/.test(after) ? 'mcp-scaffold'
      : /honesty-mcp|tools for/i.test(before) ? 'mcp-wrapped' : 'unplaced';
    claims.push({ phrase: m[0], kind, n: toNumber(m[1]), at: m.index, end: m.index + m[0].length });
  }
  for (const m of text.matchAll(OTHER_TWO)) claims.push({ phrase: m[0], kind: 'mcp-scaffold', n: toNumber(m[1]), at: m.index, end: m.index + m[0].length });
  for (const m of text.matchAll(MODULES)) claims.push({ phrase: m[0], kind: 'modules', n: toNumber(m[1]), at: m.index, end: m.index + m[0].length });
  for (const m of text.matchAll(SWITCH_ON)) claims.push({ phrase: m[0], kind: 'mcp-wrapped', n: toNumber(m[1]), at: m.index, end: m.index + m[0].length });
  for (const m of text.matchAll(COUNT)) {
    const before = text.slice(Math.max(0, m.index - 40), m.index).toLowerCase();
    const noun = m[4].toLowerCase();
    const n = toNumber(m[1]);
    if (m[2]) {
      // "has tools for eleven of the 12 kits": the first number is how many kits honesty-mcp covers.
      claims.push({ phrase: m[0], kind: noun === 'kits' && /(?:wraps|tools for)\s*$/.test(before) ? 'mcp-wrapped' : 'unplaced', n, at: m.index, end: m.index + m[0].length });
      if (m[3]) claims.push({ phrase: m[0], kind: noun === 'kits' ? 'kits' : 'unplaced', n: Number(m[3]), at: m.index, end: m.index + m[0].length });
    } else if (noun === 'kits' && /tools cover\s*$/.test(before) && /^\s+by default\b/.test(text.slice(m.index + m[0].length))) {
      // "Its tools cover ten kits by default": the kits honesty-mcp lists with code execution off.
      claims.push({ phrase: `${m[0]} by default`, kind: 'mcp-default', n, at: m.index, end: m.index + m[0].length });
    } else {
      claims.push({ phrase: m[0], kind: { kits: 'kits', examples: 'examples', presets: 'examples', packages: 'packages', tools: 'mcp-tools' }[noun], n, at: m.index, end: m.index + m[0].length });
    }
  }
  return claims;
}

function expectedCount(kind) {
  if (kind === 'kits') return KITS.length;
  if (kind === 'packages') return KITS.length + 1; // the kits plus honesty-mcp
  if (kind === 'examples') return EXAMPLES;
  if (kind === 'modules') {
    // The page's own ES modules are the .mjs files tools/build.mjs copies next to index.html.
    const list = read('tools/build.mjs').match(/for \(const file of \[([^\]]*\.mjs[^\]]*)\]\) copyFileSync/)?.[1] ?? '';
    return (list.match(/\.mjs/g) ?? []).length;
  }
  if (!MCP_COMPATIBLE) return undefined; // cannot be checked without a compatible honesty-mcp source
  const facts = mcpFacts();
  if (kind === 'mcp-wrapped') return facts.kitsInDeps.length;
  if (kind === 'mcp-default') return facts.kitsByDefault.length;
  if (kind === 'mcp-tools') return facts.tools.length;
  const scaffolds = facts.tools.filter((t) => t.startsWith('scaffold_')).length;
  if (kind === 'mcp-scaffold') return scaffolds;
  if (kind === 'mcp-checking') return facts.kitsInDeps.length - scaffolds;
  return undefined;
}

/** Problems found in one surface; the mutation checks reuse this. */
export function countProblems(name, text, { prose = true } = {}) {
  const problems = [];
  const claims = countClaims(text);
  // Prose must not carry a spelled-out number that no pattern above placed.
  if (prose) {
    for (const m of text.matchAll(SPELLED)) {
      if (!claims.some((c) => m.index >= c.at && m.index < c.end)) problems.push(`${name}: cannot place the number in "${text.slice(Math.max(0, m.index - 25), m.index + 30).replace(/\s+/g, ' ')}"`);
    }
  }
  if (name === 'built llms.txt') {
    for (const m of text.matchAll(/(?<![@.\w/-])\b(\d+)\s+([a-z][a-z-]*)\b/gi)) {
      if (!claims.some((c) => m.index >= c.at && m.index < c.end)) problems.push(`${name}: cannot place the count in "${m[0]}"`);
    }
  }
  for (const c of claims) {
    if (c.kind === 'unplaced') { problems.push(`${name}: cannot place the count in "${c.phrase}"`); continue; }
    const expected = expectedCount(c.kind);
    if (expected === undefined) continue; // honesty-mcp source absent: skipped, see the dedicated test
    if (c.n !== expected) problems.push(`${name}: "${c.phrase}" says ${c.n} but the source says ${expected} (${c.kind})`);
  }
  return problems;
}

test('the number of kits, examples and packages matches the source', () => {
  assert.equal(new Set(KIT_IDS).size, KIT_IDS.length, 'kit ids are unique');
  assert.ok(KITS.length > 0 && EXAMPLES >= KITS.length, 'every kit has at least one example');
  const problems = SURFACES.flatMap(([name, text]) => countProblems(name, text, { prose: !/\.mjs/.test(name) }));
  assert.deepEqual(problems, []);
});

test('the README states the kit count and the honesty-mcp relationship in the exact words the source supports', () => {
  const readme = SURFACES[0][1];
  assert.ok(readme.includes(`There are ${KITS.length} kits`), `README says "There are ${KITS.length} kits"`);
  assert.ok(readme.includes('Plus honesty-mcp, a separate package'), 'README names honesty-mcp as a separate package');
  assert.ok(jsonLd.description.includes(`all ${KITS.length} kits`), 'JSON-LD description counts the kits');
  // The two easy slips: the package count called "kits" (honesty-mcp included), and the kit count called "packages".
  const said = (n) => `(?:${n}|${Object.keys(WORDS).find((w) => WORDS[w] === n) ?? n})`;
  assert.ok(!new RegExp(`\\b${said(KITS.length + 1)}\\s+kits\\b`, 'i').test(readme), `no bare ${KITS.length + 1} kits`);
  assert.ok(!new RegExp(`\\b${said(KITS.length)}\\s+packages\\b`, 'i').test(readme), `no bare ${KITS.length} packages`);
});

test('honesty-mcp: the "tools for N of the kits" numbers match its source', { skip: mcpSkip }, () => {
  assertCompatibleMcpDir(MCP_DIR);
  const facts = mcpFacts();
  assert.deepEqual(facts.kitsInSource, facts.kitsInDeps, 'the kits its tools import match its dependencies');
  const wrapped = facts.kitsInDeps.length;
  assert.ok(wrapped > 0 && wrapped <= KITS.length, 'wraps at least one kit and no more kits than exist (0.4.0 wraps all of them)');
  assert.ok(facts.tools.length >= wrapped, 'at least one tool per wrapped kit');
  for (const [name, text] of SURFACES) {
    for (const c of countClaims(text).filter((x) => x.kind === 'mcp-wrapped')) assert.equal(c.n, wrapped, `${name}: "${c.phrase}"`);
  }
  // At least the README and the page dialog actually state it, so this cannot pass by saying nothing.
  // Code execution is off by default and one kit's tool exists only with it on, so both
  // also state the smaller default number.
  assert.ok(facts.kitsByDefault.length > 0 && facts.kitsByDefault.length < wrapped, 'the code-execution switch adds at least one kit');
  for (const [name, text] of SURFACES.filter(([n]) => ['README.md', 'src/page.html'].includes(n))) {
    assert.ok(countClaims(text).some((x) => x.kind === 'mcp-wrapped'), `${name} states how many kits honesty-mcp wraps`);
    const defaults = countClaims(text).filter((x) => x.kind === 'mcp-default');
    assert.ok(defaults.length > 0, `${name} states how many kits the default tool list covers`);
    for (const c of defaults) assert.equal(c.n, facts.kitsByDefault.length, `${name}: "${c.phrase}"`);
  }
  const notWrapped = KIT_IDS.filter((id) => !facts.kitsInDeps.includes(id));
  assert.equal(notWrapped.length, KITS.length - wrapped);
  // The split between kits that run a check and kits that only get a scaffold tool (starter code).
  const scaffolds = new Set(facts.tools.filter((t) => t.startsWith('scaffold_')));
  const checking = wrapped - scaffolds.size;
  const wordFor = (n) => Object.keys(WORDS).find((w) => WORDS[w] === n);
  const cap = (s) => s[0].toUpperCase() + s.slice(1);
  assert.ok(SURFACES[0][1].includes(`${cap(wordFor(checking))} of them run the check`), `README says ${wordFor(checking)} of the tools run a check`);
  assert.ok(SURFACES[0][1].includes(`the other ${wordFor(scaffolds.size)} (`), `README says ${wordFor(scaffolds.size)} tools are scaffolds`);
  assert.ok(SURFACES[1][1].includes(`${wordFor(scaffolds.size)} of them hand you starter code`), `the page says ${wordFor(scaffolds.size)} are scaffolds`);
});

// ------------------------------------------------------------------ README and page agree with KITS
test('the README lists every kit once, under its group, linked to the playground', () => {
  const readme = SURFACES[0][1];
  const headings = [...readme.matchAll(/^### (.+)$/gm)].map((m) => ({ title: m[1], at: m.index }));
  assert.deepEqual(headings.slice(0, GROUPS.length).map((h) => h.title), GROUPS, 'README group headings match GROUPS in order');
  const seen = [];
  for (const [i, h] of headings.slice(0, GROUPS.length).entries()) {
    const section = readme.slice(h.at, headings[i + 1]?.at ?? readme.length);
    const rows = [...section.matchAll(/^\| \[([a-z-]+)\]\(https:\/\/github\.com\/[^/)]+\/([a-z-]+)\) \|.*\[playground\]\(https:\/\/honestykits\.com\/#([a-z-]+)\) \|$/gm)];
    for (const [, label, repo, anchor] of rows) {
      assert.ok(label === repo && repo === anchor, `README row ${label} links to its own repo and playground anchor`);
      seen.push(label);
      assert.equal(KITS.find((k) => k.id === label)?.group, h.title, `${label} is under "${h.title}"`);
    }
  }
  assert.deepEqual([...seen].sort(), [...KIT_IDS].sort(), 'every kit appears in the README table exactly once');
});

test('every kit shows what it does not check', () => {
  for (const kit of KITS) {
    assert.ok(typeof kit.limit === 'string' && kit.limit.length > 20, `${kit.id} has a limit note`);
    assert.ok(typeof kit.question === 'string' && kit.question.endsWith('?'), `${kit.id} has a question`);
  }
});

// ------------------------------------------------------------------ license, dependencies, network
test('license claims: MIT in LICENSE, the README, the JSON-LD and every installed kit', () => {
  assert.match(read('LICENSE'), /^MIT License/m, 'LICENSE is MIT');
  assert.match(SURFACES[0][1], /^MIT licensed\.$/m, 'README closes with "MIT licensed."');
  assert.match(SURFACES[0][1], /MIT licensed, with zero runtime dependencies/, 'README says the kits are MIT licensed');
  assert.equal(jsonLd.license, 'https://opensource.org/licenses/MIT');
  for (const kit of KITS) {
    const pkg = JSON.parse(read(`node_modules/${kit.id}/package.json`));
    assert.equal(pkg.license, 'MIT', `${kit.id} declares MIT`);
  }
});

test('"zero runtime dependencies, plain ESM with types": true of every installed kit', () => {
  for (const kit of KITS) {
    const pkg = JSON.parse(read(`node_modules/${kit.id}/package.json`));
    assert.deepEqual(Object.keys(pkg.dependencies ?? {}), [], `${kit.id} has no runtime dependencies`);
    assert.equal(pkg.type, 'module', `${kit.id} is ESM`);
    assert.ok(pkg.types || pkg.exports, `${kit.id} ships types`);
    const readme = read(`node_modules/${kit.id}/README.md`);
    // The section may be called "Limits", "Known limits" or "What it does not do". It must say something.
    const heading = readme.match(/^(#{1,4}) .*(?:limit|does not do).*$/im);
    assert.ok(heading, `${kit.id} README has a limits section`);
    const after = readme.slice(heading.index + heading[0].length);
    const next = after.search(new RegExp(`^#{1,${heading[1].length}} `, 'm'));
    assert.ok((next === -1 ? after : after.slice(0, next)).trim().length > 300, `${kit.id} README limits section is not empty`);
  }
});

// A static scan, not a proof: it reads each kit's published JavaScript for the browser
// and Node network APIs. It backs "no network calls" only as far as these names go.
test('"no network calls": no installed kit contains a network API', () => {
  const NETWORK = /(?<![\w.$])(?:fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|navigator\s*\.\s*sendBeacon)|node:(?:http|https|http2|net|tls|dgram|dns|child_process)\b|from\s*['"](?:http|https|net|tls|dgram|dns|child_process)['"]/;
  const scan = (dir, kit) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) scan(file, kit);
      else if (/\.js$/.test(entry.name)) {
        const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`])\/\/.*$/gm, '$1');
        assert.ok(!NETWORK.test(code), `${kit}: ${path.relative(root, file)} references a network API`);
      }
    }
  };
  for (const kit of KITS) scan(path.join(root, 'node_modules', kit.id, 'dist'), kit.id);
});

test('the playground code itself makes no network request of its own to other sites', () => {
  for (const file of ['app.mjs', 'demos.mjs', 'viz.mjs']) {
    const code = read(file).replace(/\/\*[\s\S]*?\*\/|(^|[^:'"`])\/\/.*$/gm, '$1');
    assert.ok(!/(?<![\w.$])(?:fetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon)/.test(code), `${file} has no fetch, XHR, WebSocket, EventSource or beacon`);
  }
  // Kits are imported from the built site’s local kit directory.
  const imports = [...read('app.mjs').matchAll(/\bimport\s*\(([^\n]+)\)/g)].map((m) => m[1]);
  assert.deepEqual(imports, ['`./kits/${kit.id}@${kit.version}/index.js${query}`']);
  assert.ok(!/cdn\.jsdelivr\.net|fonts\.googleapis\.com/.test(built), 'the built page names no CDN');
});

test('benchmark links point to results in the installed kit documentation', () => {
  const targets = {
    'grounding-kit': 'readme',
    'provenance-kit': 'strict-mode-for-ci',
    'number-trace-kit': 'accuracy-on-real-data',
    'accuracy-claim-kit': 'agreement-with-a-second-implementation-and-a-spot-checked-holdout',
    'parity-kit': 'accuracy-on-real-data',
    'trust-core': 'readme',
  };
  assert.deepEqual(Object.fromEntries(KITS.filter((k) => k.benchmark).map((k) => [k.id, k.benchmark])), targets);
  for (const [id, anchor] of Object.entries(targets)) {
    const readme = read(`node_modules/${id}/README.md`);
    if (anchor === 'readme') assert.match(readme, /^# /);
    else {
      const headings = [...readme.matchAll(/^#+ (.+)$/gm)].map((m) => m[1].toLowerCase().replace(/[^\w -]/g, '').replaceAll(' ', '-'));
      assert.ok(headings.includes(anchor), `${id} README has #${anchor}`);
    }
  }
});

test('the Claims on your site README description makes no claim about what the evidence supports', () => {
  const description = read('README.md').split('\n').find((line) => line.startsWith('| [claims-registry-kit]'));
  assert.ok(description);
  assert.doesNotMatch(description, /\bback(?:ed|s)\b/i);
});

// ------------------------------------------------------------------ wording
// Quoted examples of overclaiming copy ("independently verified") are mentions, not claims.
const stripQuoted = (text) => text.replace(/"[^"\n]{1,60}"|“[^”\n]{1,60}”/g, ' ');

const BANNED = [
  [/\bcertif(?:ied|ication|ifications|ies|y)\b/i, 'certification claim'],
  [/\bfraud\b/i, 'fraud-detection claim'],
  [/\bfake\s+reviews?\b/i, 'fake-review claim'],
  [/\bguarantee[sd]?\b/i, 'guarantee'],
  [/\bverified\b/i, '"verified" claim'],
  [/\btamper[- ]proof\b|\bunhackable\b|\b100%\s+(?:accurate|secure|safe)\b/i, 'absolute security or accuracy claim'],
  [/\b(?:with|signed|attested|have|has)\s+(?:build\s+)?provenance\b|\bpublished from github\b/i, 'provenance claim about packages (check the registry before saying it)'],
];
const BRITISH = /\b(colour|behaviour|licence|favour|honour|centre|organis(?:e|ed|ing|ation)|catalogue|grey|analyse|cancelled|labelled|travelling|optimis(?:e|ed|ing))\w*\b/i;

/** Wording problems in one surface; the mutation checks reuse this. */
export function wordingProblems(name, text) {
  const problems = [];
  if (/—/.test(text)) problems.push(`${name}: contains an em dash`);
  const brit = text.match(BRITISH);
  if (brit) problems.push(`${name}: British spelling "${brit[0]}"`);
  const prose = stripQuoted(text);
  for (const [re, label] of BANNED) {
    const hit = prose.match(re);
    if (hit) problems.push(`${name}: ${label} ("${hit[0]}")`);
  }
  return problems;
}

test('public copy has no em dashes, British spellings or claims the code does not back', () => {
  // The kit-facing copy in demos.mjs is the kit names, questions and limits; the preset
  // inputs are deliberately written as the overclaiming text the kits are meant to flag.
  const kitCopy = KITS.map((k) => `${k.name}. ${k.question} ${k.limit}`).join('\n');
  const surfaces = [...SURFACES.filter(([n]) => !n.startsWith('demos.mjs')), ['kit names, questions and limits', kitCopy]];
  const problems = surfaces.flatMap(([name, text]) => wordingProblems(name, text));
  assert.deepEqual(problems, []);
});

test('the wording checks catch what they are meant to catch', () => {
  assert.ok(wordingProblems('x', 'It is certified and guaranteed.').length >= 2);
  assert.ok(wordingProblems('x', 'Our colour choice — bold.').length === 2);
  assert.ok(wordingProblems('x', 'All packages are published with provenance.').length === 1);
  assert.deepEqual(wordingProblems('x', 'Does it say "independently verified" without a source?'), []);
  assert.ok(countProblems('x', 'Try all 99 kits.').length === 1);
  assert.ok(countProblems('x', `It has ${KITS.length + 1} kits.`).length === 1);
  assert.ok(countProblems('x', `It has ${KITS.length} packages.`).length === 1);
  assert.ok(countProblems('x', 'Pick from 7777 examples.').length === 1);
  if (MCP_COMPATIBLE) assert.ok(countProblems('x', 'honesty-mcp has tools for ten of them.').length === 1, 'a pronoun count is checked');
  assert.ok(countProblems('x', 'It is a thing, and there are ten of them.').length === 1, 'a pronoun count with no context is unplaced');
  assert.ok(countProblems('x', 'The page has seven ES modules.').length === 1, 'an ES module count is checked');
  assert.ok(countProblems('x', 'There are twelve of something.').length === 1, 'an unplaced spelled-out number fails');
  assert.ok(countProblems('built llms.txt', 'The playground includes 999 checks.').length === 1, 'an unplaced digit count in llms.txt fails');
  assert.deepEqual(countProblems('x', `Try all ${KITS.length} kits and ${KITS.length + 1} packages and ${EXAMPLES} examples.`), []);
  const incompatible = mkdtempSync(path.join(tmpdir(), 'honesty-mcp-incompat-'));
  const compatible = mkdtempSync(path.join(tmpdir(), 'honesty-mcp-compat-'));
  try {
    cpSync(path.join(root, 'package.json'), path.join(incompatible, 'package.json'));
    cpSync(path.join(root, 'package.json'), path.join(compatible, 'package.json'));
    execFileSync(process.execPath, ['-e', 'const fs=require("node:fs"),[a,b]=process.argv.slice(1);fs.mkdirSync(a+"/src",{recursive:true});fs.writeFileSync(a+"/src/server.ts","// stub\\n");fs.mkdirSync(b+"/src/lib",{recursive:true});fs.writeFileSync(b+"/src/server.ts","// stub\\n");fs.writeFileSync(b+"/src/lib/codeExec.ts","export const isCodeExecEnabled=()=>false;\\n");', incompatible, compatible]);
    assert.throws(() => assertCompatibleMcpDir(incompatible), /Incompatible honesty-mcp source/);
    assert.equal(findMcpDir({}, [incompatible, compatible]), compatible, 'auto-discovery prefers a compatible checkout');
    assert.equal(findMcpDir({ HONESTY_MCP_DIR: incompatible }, [compatible]), incompatible, 'explicit HONESTY_MCP_DIR stays authoritative');
  } finally {
    rmSync(incompatible, { recursive: true, force: true });
    rmSync(compatible, { recursive: true, force: true });
  }
});

// R6: the default kit count comes from honesty-mcp's own default, isCodeExecEnabled({}), not
// only from the guard in a tool file. A copy of its source with the default flipped shows the
// count would change, so the README's default number would then fail the test above.
test('honesty-mcp: the default kit count follows its code-execution default, not only the registration guard', { skip: mcpSkip }, async () => {
  assertCompatibleMcpDir(MCP_DIR);
  assert.equal(MCP_CODE_EXEC_DEFAULT, false, 'honesty-mcp ships with code execution off when the variable is unset');
  const stated = ['README.md', 'src/page.html'].flatMap((name) => countClaims(SURFACES.find(([n]) => n === name)[1]).filter((c) => c.kind === 'mcp-default'));
  assert.ok(stated.length > 0, 'the README and the page state the default number');
  const copy = mkdtempSync(path.join(tmpdir(), 'honesty-mcp-default-on-'));
  try {
    cpSync(path.join(MCP_DIR, 'src'), path.join(copy, 'src'), { recursive: true });
    cpSync(path.join(MCP_DIR, 'package.json'), path.join(copy, 'package.json'));
    const file = path.join(copy, 'src/lib/codeExec.ts');
    const src = readFileSync(file, 'utf8');
    const flipped = src.replace(/(export const CODE_EXEC_ENABLED_BY_DEFAULT\s*=\s*)false\b/, '$1true');
    assert.notEqual(flipped, src, 'codeExec.ts still names its default in CODE_EXEC_ENABLED_BY_DEFAULT');
    writeFileSync(file, flipped);
    const on = await codeExecByDefault(copy);
    assert.equal(on, true, 'the flipped copy runs caller code by default');
    const facts = mcpFacts(copy, on);
    assert.equal(facts.kitsByDefault.length, facts.kitsInDeps.length, 'with the switch on by default, every wrapped kit is in the default list');
    for (const c of stated) assert.notEqual(c.n, facts.kitsByDefault.length, `"${c.phrase}" would no longer match, so the check above would fail`);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});
