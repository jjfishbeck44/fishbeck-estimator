// Guards the wiring between pages, routes, and styles. These are the pieces a bad merge
// can drop without breaking any unit test: vercel.json rewrites, sitemap, and shared CSS.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const PUBLIC = path.join(ROOT, 'public');
const read = (...p) => fs.readFileSync(path.join(...p), 'utf8');

const pages = fs.readdirSync(PUBLIC).filter((f) => f.endsWith('.html'));
const rewrites = JSON.parse(read(ROOT, 'vercel.json')).rewrites;
const routeMap = Object.fromEntries(rewrites.map((r) => [r.source, r.destination]));
const calculatorPages = pages.filter((p) => /js\/calculators\//.test(read(PUBLIC, p)));

// Mirrors Vercel: a path resolves through a rewrite or an exact static file. No implicit ".html".
function resolves(url) {
  const clean = url.split(/[?#]/)[0];
  if (clean === '/' || clean === '') return true;
  return fs.existsSync(path.join(PUBLIC, routeMap[clean] || clean));
}

describe('routes', () => {
  test('every rewrite points at a file that exists', () => {
    const missing = rewrites.filter((r) => !fs.existsSync(path.join(PUBLIC, r.destination)));
    expect(missing).toEqual([]);
  });

  test.each(pages)('%s has no broken internal links or assets', (page) => {
    const html = read(PUBLIC, page);
    const urls = [...html.matchAll(/(?:href|src)="(\/[^"/][^"]*|\/)"/g)].map((m) => m[1]);
    expect(urls.filter((u) => !resolves(u))).toEqual([]);
  });

  test.each(pages)('%s has no inline scripts, which the CSP would block', (page) => {
    const inline = [...read(PUBLIC, page).matchAll(/<script(?![^>]*(?:\bsrc=|application\/ld\+json))[^>]*>/g)];
    expect(inline.map((m) => m[0])).toEqual([]);
  });

  test('every calculator is linked from the tools hub', () => {
    const hub = [...read(PUBLIC, 'tools.html').matchAll(/class="tool-card" href="([^"]+)"/g)].map((m) => routeMap[m[1]]);
    expect(calculatorPages.length).toBeGreaterThan(15);
    expect(calculatorPages.filter((p) => !hub.includes('/' + p))).toEqual([]);
  });

  test('the homepage links to the tools hub', () => {
    expect(read(PUBLIC, 'index.html')).toContain('href="/tools"');
  });

  test('the sitemap lists every tool route and only live routes', () => {
    const paths = [...read(PUBLIC, 'sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
    expect(paths.filter((p) => !resolves(p))).toEqual([]);
    expect(Object.keys(routeMap).filter((r) => r.startsWith('/tools') && !paths.includes(r))).toEqual([]);
  });
});

describe('caching', () => {
  // HTML is always fresh and file names are not hashed, so cached scripts would run against newer pages.
  test('scripts and styles are revalidated on every load', () => {
    const rule = JSON.parse(read(ROOT, 'vercel.json')).headers.find((h) => h.source === '/(css|js)/(.*)');
    expect(rule.headers.find((h) => h.key === 'Cache-Control').value).toBe('public, max-age=0, must-revalidate');
  });
});

describe('styles', () => {
  // Classes used only as JS hooks, never styled.
  const JS_HOOKS = ['assess-item', 'svc-item', 'turn-item'];

  test.each(['tools.html', ...calculatorPages])('%s only uses classes that are styled', (page) => {
    const html = read(PUBLIC, page);
    const linked = [...html.matchAll(/<link rel="stylesheet" href="(\/css\/[^"]+)"/g)].map((m) => read(PUBLIC, m[1].split('?')[0])).join('\n');
    const used = new Set([...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean));
    const unstyled = [...used].filter((c) => !JS_HOOKS.includes(c) && !new RegExp('\\.' + c + '(?![\\w-])').test(linked));
    expect(unstyled).toEqual([]);
  });
});
