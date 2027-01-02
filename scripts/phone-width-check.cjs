'use strict';
// Runs in the smoke job, against the built image in a real browser: every page
// must fit a 390 px phone (spec me-core R10.1). jsdom has no layout, so unit
// tests cannot see this; a full npub once made the dashboard 580 px wide, live.
//
// Signs in with a stand-in browser extension and answers the API here, so it
// needs no account and no backend.
const http = require('http');
const { chromium } = require('playwright');
const { finalizeEvent, generateSecretKey, getPublicKey } = require('nostr-tools/pure');

const APP = new URL(process.env.SMOKE_URL || 'http://appundertest:8080');
const WIDTH = 390;
// A throwaway key that signs for real: @cloistr/auth checks what an extension hands back.
const KEY = generateSecretKey();
const ME = getPublicKey(KEY);
const OTHER = '489601ed5e4a0c1dab46890e53eb63daba95bb21b7fffa9e214bd72f4ed90a46';
const own = (username, main) => ({
  id: main ? 1 : 2, username, domain: 'cloistr.xyz', pubkey: ME, active: true, verified: true,
  is_primary: main, nip05_active: main,
});
const address = { ...own('averylongusernameindeed', true), relays: [], addresses: [own('averylongusernameindeed', true), own('anotherquitelongname', false)] };
const ANSWERS = {
  'GET /addresses/me': address,
  'GET /credits': { balance_sats: 1250 },
  'GET /pricing/tiers': { tiers: [] },
  'GET /products/storage': { products: [{ id: 's10', name: 'Storage +10 GiB (30d)', description: '10 GiB added to your shared pool for 30 days', price_sats: 500 }] },
  'POST /addresses/transfer': { message: 'ok' },
  'POST /purchase/quote': { username: 'averylongusernameindeed', available: true, price_sats: 1000, tier: 'standard', credits: 0 },
  'POST /purchase/invoice': { invoice_id: 'inv1', username: 'averylongusernameindeed', amount_sats: 1000, payment_request: 'lnbc10u1' + 'p4ngd3app52kwaz3ca545d'.repeat(12), expires_at: new Date(Date.now() + 3600e3).toISOString() },
};

// CI serves the image over plain http on another host. Browsers withhold
// crypto.subtle there, and the app signs request bodies with it, so a transfer
// fails as it never would on a real (https) site. A local address counts as
// secure, so the browser reaches the app through this relay.
const relay = http.createServer((req, res) => {
  req.pipe(http.request({ hostname: APP.hostname, port: APP.port || 80, path: req.url, method: req.method, headers: { ...req.headers, host: APP.host } }, (r) => {
    res.writeHead(r.statusCode, r.headers);
    r.pipe(res);
  }).on('error', (e) => res.writeHead(502).end(e.message)));
});

(async () => {
  await new Promise((up) => relay.listen(0, '127.0.0.1', up));
  const URL_ = `http://127.0.0.1:${relay.address().port}`;
  const browser = await chromium.launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  const wide = [];
  let page;
  try {
    page = await browser.newPage({ viewport: { width: WIDTH, height: 900 } });
    await page.exposeFunction('standInSign', (e) => finalizeEvent(e, KEY));
    await page.addInitScript((pubkey) => {
      window.asked = 0;
      window.nostr = {
        getPublicKey: async () => { window.asked++; return pubkey; },
        signEvent: (e) => ++window.asked && window.standInSign({ kind: e.kind, created_at: e.created_at, tags: e.tags, content: e.content }),
      };
    }, ME);
    await page.route('**/api/v1/**', (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== new URL(URL_).origin) return route.abort();
      const answer = ANSWERS[`${route.request().method()} ${url.pathname.replace('/api/v1', '')}`];
      return route.fulfill({ status: answer ? 200 : 404, contentType: 'application/json', body: JSON.stringify(answer || { error: 'not found' }) });
    });

    // text: what must be on screen first, so an empty page cannot pass.
    const check = async (name, text) => {
      await page.getByText(text).first().waitFor({ timeout: 15000 });
      await page.waitForTimeout(300);
      const over = await page.evaluate(() => {
        const by = document.documentElement.scrollWidth - window.innerWidth;
        const past = [...document.body.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1 && !e.children.length);
        return { by, past: past.slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${e.className}`) };
      });
      console.log(`[width] ${name}: ${over.by > 0 ? `${over.by} px too wide (${over.past.join(', ')})` : 'fits'}`);
      if (over.by > 0) wide.push(name);
    };
    // Moves inside the app: after a full load the extension waits for a click.
    const go = (path) => page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate', { state: {} })); }, path);

    for (const [path, text] of [['/', /identity on Nostr/i], ['/register', /verified name/i], ['/lookup', 'Look Up Address']]) {
      await page.goto(URL_ + path, { waitUntil: 'load' });
      await check(`${path} signed out`, text);
    }
    await page.goto(`${URL_}/dashboard`, { waitUntil: 'load' });
    await check('/dashboard signed out', 'Please sign in to view your dashboard.');

    await page.getByRole('button', { name: /^sign in$/i }).first().click();
    const extension = page.getByRole('button', { name: /browser extension/i });
    if (!(await extension.isVisible().catch(() => false))) await page.getByRole('button', { name: /other|more|advanced|nostr/i }).first().click();
    await extension.click();
    await check('/dashboard with two addresses', 'Your addresses');

    // A reload keeps the extension sign-in, but asks the extension nothing and
    // shows nothing of theirs until somebody clicks.
    // The page reports on itself: to Chromium, whatever Playwright runs in a page
    // (a wait or a look at its text too) is the act of a person, and would count
    // as the click.
    await page.addInitScript(() => setTimeout(() => window.report({
      asked: window.asked, active: navigator.userActivation.isActive, text: document.body.innerText,
    }), 8000));
    const reported = new Promise((resolve) => page.exposeFunction('report', resolve));
    await page.waitForTimeout(300);
    await page.reload({ waitUntil: 'commit' });
    const early = await reported;
    console.log(`[width] after a reload: extension asked ${early.asked} times, user activation ${early.active}`);
    if (early.asked || early.text.includes(address.username) || !/needs to confirm it is you/.test(early.text)) {
      throw new Error(`after a reload, before a click: extension asked ${early.asked} times, page says: ${early.text.slice(0, 300)}`);
    }
    await check('/dashboard after a reload', /needs to confirm it is you/);
    await page.getByRole('button', { name: 'Show my dashboard' }).click();
    await check('/dashboard after the click', 'Your addresses');

    await page.getByPlaceholder(/npub/i).fill(OTHER);
    await page.getByRole('button', { name: 'Continue' }).click();
    await check('transfer, confirming', /will belong to/);
    await page.getByLabel(/to confirm/i).fill(address.username);
    await page.getByRole('button', { name: /^transfer /i }).click();
    await check('transfer, done', /now belongs to/);

    await go(`/purchase/${address.username}`);
    await check('/purchase', 'Total');
    // Each value sits on its own row, right of its label. The tier once floated
    // to the top of the card in white, on the page but not to be seen.
    const loose = await page.locator('.quote-row').evaluateAll((rows) => rows.filter((row) => {
      const [label, value] = [...row.children].map((e) => e.getBoundingClientRect());
      const box = row.getBoundingClientRect();
      return value.top < box.top || value.bottom > box.bottom || value.left < label.right + 8;
    }).map((row) => row.innerText.replace(/\s+/g, ' ')));
    if (loose.length) throw new Error(`/purchase values off their row or touching the label: ${loose.join('; ')}`);
    await page.getByRole('button', { name: /pay now/i }).click();
    await check('/purchase with an invoice', /Expires in/);
    await go(`/success/${address.username}`);
    await check('/success', /congratulations/i);

    if (wide.length) throw new Error(`wider than ${WIDTH} px: ${wide.join('; ')}`);
    console.log(`[width] PASS: every page fits ${WIDTH} px`);
  } catch (err) {
    console.error(`[width] FAIL: ${err.message}`);
    if (page) {
      console.error(`[width] errors shown: ${(await page.locator('.error-message').allInnerTexts().catch(() => [])).join(' | ') || 'none'}`);
      console.error(`[width] on screen: ${(await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 500)}`);
    }
    process.exitCode = 1;
  } finally {
    await browser.close();
    relay.close();
    relay.closeAllConnections();
  }
})();
