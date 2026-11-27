/* Shared test harness for the price-list pages, run with jsdom.
 * See tests/README.md. */
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.join(__dirname, '..');

let failures = 0;
function check(name, condition, extra) {
    if (condition) {
        console.log('PASS  ' + name);
    } else {
        failures += 1;
        console.log('FAIL  ' + name + (extra ? '  ->  ' + JSON.stringify(extra) : ''));
    }
}

const FIXTURE = [
    { id: '11111111-1111-1111-1111-111111111111', category: 'Bedding Plants', name: 'Petunia', price: '3.50', offer: '', stock: '', comments: '', tags: 'Surfinia, Wave', updated_at: '2026-04-02T10:00:00Z' },
    { id: '22222222-2222-2222-2222-222222222222', category: 'Bedding Plants', name: 'Geranium', price: '1 for 4', offer: 'Bundle of 4', stock: 'Low Stock', comments: 'New delivery Friday', tags: '', updated_at: '2026-04-05T10:00:00Z' },
    { id: '33333333-3333-3333-3333-333333333333', category: 'Shrubs', name: '2L Acer', price: '12.00', offer: '', stock: 'Out of Stock', comments: '', tags: 'Japanese maple', updated_at: null },
    { id: '44444444-4444-4444-4444-444444444444', category: 'Basket Plants', name: 'Fuchsia', price: '2.00', offer: '', stock: '', comments: '', tags: 'Trailing, Shade', updated_at: null }
];

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function makePage(file, setup) {
    const html = fs.readFileSync(path.join(ROOT, file), 'utf8');

    const calls = { fetch: [], alerts: [], confirms: [], navigations: [], jsdomErrors: [] };

    /* jsdom cannot follow a redirect, so leaving a page raises "Not implemented:
     * navigation" as an error. That is expected - it is how both pages hand over -
     * so those are counted instead of printed over the results. */
    const virtualConsole = new VirtualConsole();
    virtualConsole.on('jsdomError', error => {
        const message = String(error && error.message);
        if (/Not implemented: navigation/i.test(message)) calls.navigations.push(message);
        else calls.jsdomErrors.push(message);
    });
    virtualConsole.sendTo(console, { omitJSDOMErrors: true });

    const dom = new JSDOM(html, {
        url: 'http://localhost/' + file,
        runScripts: 'outside-only',
        pretendToBeVisual: true,
        virtualConsole
    });

    const { window } = dom;

    window.fetch = async (url, options) => {
        calls.fetch.push({ url: String(url), options: options || {} });
        const status = window.__nextStatus || 200;
        window.__nextStatus = 200;
        return {
            ok: status >= 200 && status < 300,
            status,
            json: async () => ({ message: 'stub' })
        };
    };

    window.alert = message => calls.alerts.push(message);
    window.confirm = message => { calls.confirms.push(message); return true; };
    window.Element.prototype.scrollIntoView = function () { };
    window.scrollTo = function () { };

    window.supabase = {
        createClient: () => ({
            from: () => ({
                select: async () => ({ data: window.__fixture || FIXTURE, error: null })
            })
        })
    };

    if (typeof setup === 'function') setup(window);

    window.eval(fs.readFileSync(path.join(ROOT, 'config.js'), 'utf8'));
    window.eval(fs.readFileSync(path.join(ROOT, 'shared.js'), 'utf8'));
    window.eval(fs.readFileSync(path.join(ROOT, file === 'index.html' ? 'app.js' : 'admin.js'), 'utf8'));

    return { dom, window, calls };
}

module.exports = { makePage, check, wait, FIXTURE, ROOT, summary: () => failures };

