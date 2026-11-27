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

    console.log('\nfailures: ' + summary());
    process.exit(summary() ? 1 : 0);
})();

