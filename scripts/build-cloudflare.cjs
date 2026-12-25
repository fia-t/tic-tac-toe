/*
 * Сайт для Cloudflare Workers зі статикою → dist/cloudflare/.
 *
 *   dist/cloudflare/assets/          статичний експорт Next (CF_EXPORT=1, next.config.ts) + _headers з security-headers.mjs
 *   dist/cloudflare/wrangler.jsonc   platforms/cloudflare/wrangler.jsonc з публічним FIREBASE_API_KEY (з .env.local)
 *                                    і main → platforms/cloudflare/worker.ts (wrangler сам його бандлить)
 *
 * Серверні маршрути Vercel (app/api, app/game) у статичний експорт не йдуть - їх на час збірки
 * ховаємо (_папка для Next приватна); на Cloudflare їх робить worker.ts. Так само middleware.ts
 * (місток зі старої адреси, лише для Vercel).
 *
 * npm run cloudflare - зібрати; npm run cloudflare:deploy - зібрати й задеплоїти.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'platforms', 'cloudflare');
const OUT = path.join(ROOT, 'dist', 'cloudflare');
const EXPORT = path.join(ROOT, '.next-cf'); // з output: "export" Next кладе експорт у сам distDir
const SITE_URL = 'https://tictactoe.anytimegames.net';

const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.local'), 'utf8').split(/\r?\n/)) {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
}
const apiKey = env.NEXT_PUBLIC_FIREBASE_API_KEY;
if (!apiKey) throw Error('build-cloudflare: NEXT_PUBLIC_FIREBASE_API_KEY missing (.env.local)');

const HIDE = [
  ['app/api', 'app/_api'],
  ['app/game', 'app/_game'],
  ['middleware.ts', '_middleware.ts.off'],
].map(([from, to]) => [path.join(ROOT, from), path.join(ROOT, to)]);

if (!process.argv.includes('--no-next')) {
  for (const [, hidden] of HIDE) if (fs.existsSync(hidden)) throw Error(`build-cloudflare: ${path.relative(ROOT, hidden)} exists (an earlier build stopped half-way?): move it back`);
  const moved = [];
  try {
    for (const [from, to] of HIDE) if (fs.existsSync(from)) { fs.renameSync(from, to); moved.push([from, to]); }
    fs.rmSync(EXPORT, { recursive: true, force: true });
    execFileSync(process.execPath, [require.resolve('next/dist/bin/next'), 'build'], {
      cwd: ROOT,
      stdio: 'inherit',
      env: { ...process.env, CF_EXPORT: '1', NEXT_PUBLIC_SITE_URL: SITE_URL, NODE_ENV: 'production' },
    });
  } finally {
    for (const [from, to] of moved.reverse()) fs.renameSync(to, from);
  }
}
if (!fs.existsSync(path.join(EXPORT, 'index.html'))) throw Error('build-cloudflare: no static export in out/');

fs.rmSync(OUT, { recursive: true, force: true });
fs.cpSync(EXPORT, path.join(OUT, 'assets'), { recursive: true });

// Заголовки безпеки для статики (на Vercel їх дає next.config.ts headers()).
(async () => {
  const { securityHeaders } = await import(require('node:url').pathToFileURL(path.join(ROOT, 'security-headers.mjs')).href);
  const lines = ['/*', ...securityHeaders(false).map(({ key, value }) => `  ${key}: ${value}`)];
  // sw.js не має кешуватись надовго - інакше оновлення service worker доходять із запізненням
  lines.push('/sw.js', '  Cache-Control: no-cache');
  lines.push('/opengraph-image', '  Content-Type: image/png');
  lines.push('/_next/static/*', '  Cache-Control: public, max-age=31536000, immutable');
  fs.writeFileSync(path.join(OUT, 'assets', '_headers'), lines.join('\n') + '\n');

  // смужка сайту над грою (../../anytimegames-site, спершу зібрати його): worker.ts віддає bar.html людині, гра - в рамці під нею
  const { shell } = require(path.join(ROOT, '..', '..', '..', 'anytimegames-site', 'scripts', 'bar-shell.mjs'));
  fs.writeFileSync(path.join(OUT, 'assets', 'bar.html'), shell({ slug: 'tic-tac-toe-online', page: fs.readFileSync(path.join(EXPORT, 'index.html'), 'utf8') }));

  let config = fs.readFileSync(path.join(SRC, 'wrangler.jsonc'), 'utf8');
  const swaps = [
    ['"main": "worker.ts"', '"main": "../../platforms/cloudflare/worker.ts"'],
    ['"directory": "../../dist/cloudflare/assets"', '"directory": "assets"'],
    ['"GITHUB_BUILD_REF": "main"', `"GITHUB_BUILD_REF": "main",\n    "FIREBASE_API_KEY": ${JSON.stringify(apiKey)}`],
  ];
  for (const [from, to] of swaps) {
    if (!config.includes(from)) throw Error(`build-cloudflare: wrangler.jsonc has no ${from}`);
    config = config.replace(from, to);
  }
  fs.writeFileSync(path.join(OUT, 'wrangler.jsonc'), config);

  let files = 0, bytes = 0;
  (function walk(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else { files++; bytes += fs.statSync(f).size; } } })(path.join(OUT, 'assets'));
  console.log(`dist/cloudflare: ${files} static files, ${(bytes / 1048576).toFixed(1)} MB + worker.ts`);
})().catch((error) => { console.error(error); process.exit(1); });
