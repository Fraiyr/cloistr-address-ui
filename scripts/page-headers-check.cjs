'use strict';
// Smoke check, run on the built image in CI (see .gitlab-ci.yml).
//
// Every page is asked for again on each visit, so that a release is seen at
// once, and carries the Content-Security-Policy, reporting only. Hashed assets
// stay cached for a year and carry neither.
const URL_ = process.env.SMOKE_URL || 'http://appundertest:8080';
const REPORT = 'content-security-policy-report-only';

(async () => {
  const bad = [];
  const want = (ok, what) => { if (!ok) bad.push(what); };
  let html = '';
  for (const path of ['/', '/index.html', '/dashboard', '/purchase/alice']) {
    const res = await fetch(URL_ + path);
    html = await res.text();
    const cache = res.headers.get('cache-control');
    const csp = res.headers.get(REPORT) || '';
    want(res.status === 200, `${path}: HTTP ${res.status}`);
    want(cache === 'no-cache', `${path}: Cache-Control "${cache}", want "no-cache"`);
    // A header sent twice arrives joined by a comma.
    want(/^default-src 'self'; script-src 'self';[^,]*frame-ancestors 'none'$/.test(csp), `${path}: ${REPORT} "${csp}"`);
    want(!res.headers.has('content-security-policy'), `${path}: the policy is enforced`);
    // The browser's own cache would hide the 304 from fetch; Node has none.
    const again = await fetch(URL_ + path, { headers: { 'If-None-Match': res.headers.get('etag') || '' } });
    want(again.status === 304, `${path}: unchanged, but HTTP ${again.status} instead of 304`);
  }
  const asset = (html.match(/\/assets\/[^"']+\.js/) || [])[0];
  want(asset, 'the page names no script in /assets/');
  if (asset) {
    const res = await fetch(URL_ + asset);
    want(/immutable/.test(res.headers.get('cache-control') || ''), `${asset}: not cached for good`);
    want(!res.headers.has(REPORT), `${asset}: carries the policy`);
  }
  if (bad.length) throw new Error(bad.join('\n  '));
  console.log('[smoke] PASS: pages are revalidated and carry the policy, reporting only; assets stay cached');
})().catch((err) => {
  console.error(`[smoke] FAIL: ${err.message}`);
  process.exitCode = 1;
});
