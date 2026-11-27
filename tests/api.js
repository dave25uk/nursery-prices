/* Smoke test for the write API (api/products.js), run with plain node. */
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { check, ROOT, summary } = require('./harness');

const ADMIN_PIN = '4821';

/* The handler is an ES module inside a folder with no package.json, so copy it
 * to .mjs to import it. */
const copy = path.join(__dirname, '.tmp-products.mjs');
fs.copyFileSync(path.join(ROOT, 'api', 'products.js'), copy);
process.on('exit', () => {
    try { fs.unlinkSync(copy); } catch (error) { /* already gone */ }
});

function makeRes() {
    const res = {
        statusCode: 200,
        body: undefined,
        headers: {},
        setHeader(name, value) { this.headers[name] = value; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; }
    };
    return res;
}

(async () => {
    const { default: handler } = await import(pathToFileURL(copy).href);

    const call = async (options) => {
        const req = {
            method: options.method || 'POST',
            headers: Object.assign({ 'x-forwarded-for': '10.0.0.1' }, options.headers),
            body: options.body
        };
        const res = makeRes();
        await handler(req, res);
        return res;
    };

    const post = (body, pin = ADMIN_PIN) => call({ headers: { 'x-admin-pin': pin }, body });

    process.env.ADMIN_PIN = ADMIN_PIN;
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key';

    const upstream = [];
    global.fetch = async (url, options) => {
        upstream.push({ url: String(url), options: options || {} });
        return { ok: true, status: 200, json: async () => ([{ id: 'new-id' }]) };
    };

    // ---- transport guard rails ----
    let res = await call({ method: 'GET' });
    check('GET is refused', res.statusCode === 405 && res.headers.Allow === 'POST', res.statusCode);

    res = await call({ method: 'POST', body: { action: 'verify' } });
    check('a missing PIN is rejected', res.statusCode === 401, res.statusCode);

    res = await post({ action: 'verify' }, 'wrong');
    check('a wrong PIN is rejected', res.statusCode === 401);

    const savedPin = process.env.ADMIN_PIN;
    delete process.env.ADMIN_PIN;
    res = await post({ action: 'verify' });
    check('a server without ADMIN_PIN refuses everything', res.statusCode === 500, res.body);
    process.env.ADMIN_PIN = savedPin;

    res = await post({ action: 'verify' });
    check('the PIN check passes without touching the database',
        res.statusCode === 200 && upstream.length === 0, res.body);

    // ---- PIN lockout ----
    // Ten wrong attempts are allowed; the eleventh is refused.
    for (let attempt = 0; attempt < 10; attempt += 1) {
        await call({ headers: { 'x-admin-pin': 'nope', 'x-forwarded-for': '10.9.9.9' }, body: { action: 'verify' } });
    }
    res = await call({ headers: { 'x-admin-pin': 'nope', 'x-forwarded-for': '10.9.9.9' }, body: { action: 'verify' } });
    const locked = await call({ headers: { 'x-admin-pin': ADMIN_PIN, 'x-forwarded-for': '10.9.9.9' }, body: { action: 'verify' } });
    check('eleven wrong PINs trigger a 429', res.statusCode === 429, res.statusCode);
    check('the lockout also blocks the right PIN', locked.statusCode === 429, locked.statusCode);
    check('other callers are unaffected',
        (await call({ headers: { 'x-admin-pin': ADMIN_PIN, 'x-forwarded-for': '10.0.0.2' }, body: { action: 'verify' } })).statusCode === 200);

    // A shop that mistyped the PIN too often should not lose the session it
    // already has: the lockout guards the PIN, not the cookie.
    const goodSession = (await call({
        headers: { 'x-admin-pin': ADMIN_PIN, 'x-forwarded-for': '10.0.0.3' },
        body: { action: 'verify' }
    })).headers['Set-Cookie'].split(';')[0];
    const lockedWithCookie = await call({
        headers: { cookie: goodSession, 'x-forwarded-for': '10.9.9.9' },
        body: { action: 'session' }
    });
    check('a valid session survives the lockout',
        lockedWithCookie.statusCode === 200, lockedWithCookie.statusCode);

    // ---- validation ----
    upstream.length = 0;
    res = await post({ action: 'frobnicate' });
    check('an unknown action is refused', res.statusCode === 400, res.body);

    res = await post({ action: 'create', product: { name: 'Rose', price: '', category: 'Shrubs' } });
    check('a product without a price is refused', res.statusCode === 400, res.body);
    check('nothing reached Supabase', upstream.length === 0);

    res = await post({ action: 'update', id: "1; drop table products", product: { name: 'Rose', price: '3', category: 'Shrubs' } });
    check('a malformed id is refused', res.statusCode === 400, res.body);

    res = await post({ action: 'delete', id: 'not-a-uuid' });
    check('delete also validates the id', res.statusCode === 400, res.body);

    // ---- create ----
    upstream.length = 0;
    res = await post({
        action: 'create',
        product: {
            category: '  Bedding   Plants ',
            name: '  Busy   Lizzie ',
            price: ' 3 for 10 ',
            offer: '',
            stock: 'Low Stock',
            comments: '',
            tags: 'Pink, Purple',
            id: 'hacked',
            updated_at: '1999-01-01'
        }
    });
    const sentCreate = JSON.parse(upstream[0].options.body);
    check('create posts to the products table',
        upstream[0].url === 'https://example.supabase.co/rest/v1/products' && upstream[0].options.method === 'POST');
    check('whitespace is collapsed', sentCreate.name === 'Busy Lizzie' && sentCreate.category === 'Bedding Plants',
        sentCreate);
    check('only known columns are sent',
        Object.keys(sentCreate).sort().join(',') === 'category,comments,name,offer,price,stock,tags',
        Object.keys(sentCreate));
    check('the service key is used server side',
        upstream[0].options.headers.apikey === 'service-key' &&
        upstream[0].options.headers.Authorization === 'Bearer service-key');
    check('the result is passed back', res.statusCode === 200 && res.body[0].id === 'new-id', res.body);

    // ---- length caps ----
    upstream.length = 0;
    await post({ action: 'create', product: { category: 'Shrubs', name: 'x'.repeat(500), price: '1' } });
    const capped = JSON.parse(upstream[0].options.body);
    check('long text is truncated to the column limit', capped.name.length === 120, capped.name.length);

    // ---- update ----
    upstream.length = 0;
    res = await post({
        action: 'update',
        id: '11111111-1111-1111-1111-111111111111',
        product: { category: 'Bedding Plants', name: 'Petunia', price: '3.75', stock: 'Out of Stock' }
    });
    check('update patches the row by id',
        upstream[0].options.method === 'PATCH' &&
        upstream[0].url === 'https://example.supabase.co/rest/v1/products?id=eq.11111111-1111-1111-1111-111111111111',
        upstream[0].url);
    check('cleared fields are still sent',
        JSON.parse(upstream[0].options.body).offer === undefined);
    check('update succeeds', res.statusCode === 200);

    // ---- numeric legacy ids ----
    upstream.length = 0;
    res = await post({ action: 'delete', id: 17 });
    check('numeric ids are allowed', res.statusCode === 200 &&
        upstream[0].url.indexOf('id=eq.17') !== -1, upstream[0].url);

    // ---- Supabase failures are reported ----
    upstream.length = 0;
    global.fetch = async () => ({
        ok: false,
        status: 409,
        json: async () => ({ message: 'duplicate key value violates unique constraint' })
    });
    res = await post({ action: 'create', product: { category: 'Shrubs', name: 'Acer', price: '9' } });
    check('a database error keeps its status', res.statusCode === 409, res.statusCode);
    check('the database message is passed on',
        /duplicate key/i.test(res.body.error), res.body);

    global.fetch = async () => ({ ok: false, status: 500, json: async () => { throw new Error('not json'); } });
    res = await post({ action: 'create', product: { category: 'Shrubs', name: 'Acer', price: '9' } });
    check('a non-JSON error body still produces a message',
        res.statusCode === 500 && !!res.body.error, res.body);

    check('responses are never cached', res.headers['Cache-Control'] === 'no-store', res.headers);

    // ---- session cookie ----
    upstream.length = 0;
    global.fetch = async (url, options) => {
        upstream.push({ url: String(url), options: options || {} });
        return { ok: true, status: 200, json: async () => ([{ id: 'new-id' }]) };
    };

    res = await call({ headers: { 'x-admin-pin': ADMIN_PIN, 'x-forwarded-for': '10.1.1.1' }, body: { action: 'verify' } });
    const setCookie = res.headers['Set-Cookie'] || '';
    const cookie = setCookie.split(';')[0];
    check('a correct PIN issues a session cookie',
        res.statusCode === 200 && /^forge_admin=/.test(cookie) && cookie.length > 20, setCookie);
    check('the cookie is HttpOnly and SameSite=Strict',
        /HttpOnly/i.test(setCookie) && /SameSite=Strict/i.test(setCookie), setCookie);
    check('the cookie lasts the session TTL', /Max-Age=28800/.test(setCookie), setCookie);
    check('the cookie is not marked Secure over plain HTTP', !/Secure/i.test(setCookie), setCookie);

    const sentSecure = await call({
        headers: { 'x-admin-pin': ADMIN_PIN, 'x-forwarded-for': '10.1.1.3', 'x-forwarded-proto': 'https' },
        body: { action: 'verify' }
    });
    check('the cookie is Secure behind HTTPS',
        /Secure/i.test(sentSecure.headers['Set-Cookie'] || ''), sentSecure.headers['Set-Cookie']);

    const wrongPin = await call({ headers: { 'x-admin-pin': 'nope', 'x-forwarded-for': '10.1.1.4' }, body: { action: 'verify' } });
    check('a wrong PIN is not handed a cookie', !wrongPin.headers['Set-Cookie'], wrongPin.headers);

    res = await call({ headers: { cookie, 'x-forwarded-for': '10.1.1.5' }, body: { action: 'session' } });
    check('a valid cookie answers the session check',
        res.statusCode === 200 && res.body.session === true, res.body);

    res = await call({ headers: { 'x-forwarded-for': '10.1.1.5' }, body: { action: 'session' } });
    check('no cookie means no session', res.statusCode === 401, res.statusCode);

    res = await call({
        headers: { cookie: cookie.slice(0, -1) + (cookie.slice(-1) === 'A' ? 'B' : 'A'), 'x-forwarded-for': '10.1.1.6' },
        body: { action: 'session' }
    });
    check('a tampered cookie is refused', res.statusCode === 401, res.statusCode);

    res = await call({ headers: { cookie: 'forge_admin=12345', 'x-forwarded-for': '10.1.1.7' }, body: { action: 'session' } });
    check('an unsigned cookie is refused', res.statusCode === 401, res.statusCode);

    // The whole point: a write needs no PIN header once the cookie is set.
    upstream.length = 0;
    res = await call({
        headers: { cookie, 'x-forwarded-for': '10.1.1.8' },
        body: { action: 'create', product: { category: 'Shrubs', name: 'Acer', price: '9' } }
    });
    check('a valid cookie authorises a write',
        res.statusCode === 200 && upstream.length === 1, { status: res.statusCode, body: res.body });

    res = await call({ headers: { 'x-forwarded-for': '10.1.1.9' }, body: { action: 'create', product: { category: 'Shrubs', name: 'Acer', price: '9' } } });
    check('a write without a cookie or PIN is refused', res.statusCode === 401, res.statusCode);

    res = await call({ headers: { 'x-forwarded-for': '10.1.1.10' }, body: { action: 'logout' } });
    check('logging out clears the cookie',
        res.statusCode === 200 && /Max-Age=0/.test(res.headers['Set-Cookie'] || ''), res.headers);

    check('logging out needs no PIN', res.statusCode === 200);

    // An old page that still sends the PIN can write in one go, and is handed a
    // cookie on the way out instead of a bare success.
    upstream.length = 0;
    res = await call({ headers: { 'x-admin-pin': ADMIN_PIN, 'x-forwarded-for': '10.1.1.11' }, body: { action: 'delete', id: '22222222-2222-2222-2222-222222222222' } });
    check('a PIN-only write still works', res.statusCode === 200 && upstream.length === 1, res.body);
    check('a PIN-only write is upgraded to a cookie',
        /^forge_admin=/.test((res.headers['Set-Cookie'] || '')), res.headers);

    console.log('\nfailures: ' + summary());
    process.exit(summary() ? 1 : 0);
})();

