const fs = require('fs');
const { makePage, check, wait, summary, ROOT } = require('./harness');

(async () => {
    const { window, calls } = makePage('index.html');

    // init runs on load; make sure it did (jsdom may have fired DOMContentLoaded already)
    await wait(60);
    if (!window.app || !window.app.data.length) {
        if (window.app) window.app.init();
        await wait(60);
    }

    const doc = window.document;
    const $ = sel => doc.querySelector(sel);
    const $$ = sel => Array.prototype.slice.call(doc.querySelectorAll(sel));

    check('app object exposed', !!window.app);
    check('products loaded from the client', window.app.data.length === 4, window.app.data.length);

    // ---- sidebar ----
    const navLabels = $$('#sidebar-nav .nav-btn').map(b => b.textContent.trim());
    check('sidebar starts with HOME', navLabels[0] === 'HOME', navLabels);
    check('categories are listed alphabetically',
        navLabels.slice(1).join('|') === 'BASKET PLANTS|BEDDING PLANTS|SHRUBS', navLabels);
    check('HOME is active on first load',
        $$('#sidebar-nav .nav-btn')[0].classList.contains('active'));

    // ---- the phone drawer (open / close) ----
    // The button that opens it is hidden by CSS above 600px, but the wiring is
    // the same on every screen, so these run here too.
    const drawer = $('#nav-toggle');
    const sidebar = $('#sidebar');
    check('the drawer button starts closed',
        !!drawer && drawer.getAttribute('aria-expanded') === 'false');
    check('the drawer itself starts closed', !sidebar.classList.contains('open'));

    drawer.click();
    check('the button opens the drawer',
        sidebar.classList.contains('open') && drawer.getAttribute('aria-expanded') === 'true');
    check('the backdrop covers the prices while it is open',
        $('#nav-backdrop').hidden === false);

    $('#nav-close').click();
    check('the close button shuts the drawer',
        !sidebar.classList.contains('open') && $('#nav-backdrop').hidden === true);

    drawer.click();
    doc.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
    check('Escape shuts the drawer', !sidebar.classList.contains('open'));

    check('the drawer button names the current view',
        $('#nav-toggle-text').textContent === 'Categories',
        $('#nav-toggle-text').textContent);

    const beddingNav = $$('#sidebar-nav .nav-btn')[2];
    check('the category colour travels with the button',
        /--cat:#[0-9a-f]{6}/i.test(beddingNav.getAttribute('style') || '') &&
        /--cat-ink:(#fff|#141414)/i.test(beddingNav.getAttribute('style') || ''),
        beddingNav.getAttribute('style'));

    // ---- home view ----
    check('home view shows the logo', !!$('#main-content .home-view img'));
    check('home view shows the price list heading',
        ($('#main-content .home-title') || {}).textContent === 'Price List');
    check('last updated date is shown',
        /2026/.test(($('#main-content .home-updated') || {}).textContent || ''),
        ($('#main-content .home-updated') || {}).textContent);

    // ---- the top edge of an installed app (iOS) ----
    // iOS fades the status bar of an app opened from the home screen; a fixed,
    // non-interactive strip in that edge keeps it solid. It must be inert, and
    // it must stay out of the way of a tablet or a browser tab.
    const strip = $('.status-bar-fix');
    check('the top edge has a strip for an installed app', !!strip);
    check('the strip is hidden from screen readers',
        !!strip && strip.getAttribute('aria-hidden') === 'true');

    const css = fs.readFileSync(ROOT + '/style.css', 'utf8');
    const stripRule = (css.match(/@media \(display-mode: standalone\)[^{]*\{[\s\S]*?\r?\n\}/) || [''])[0];
    check('the strip is only switched on when the app is installed',
        /\.status-bar-fix/.test(stripRule), stripRule.slice(0, 60));
    check('the strip hugs the top edge and ignores taps',
        /inset:\s*0 0 auto/.test(stripRule) && /pointer-events:\s*none/.test(stripRule),
        stripRule.length);

    // ---- the logo sits in the middle of the screen ----
    // .content keeps 42px spare on the right for the A-Z rail, which the home
    // view never shows, so the logo used to sit 21px left of centre.
    check('the home view cancels the A-Z gutter so the logo is centred',
        /--rail-gutter:\s*42px/.test(css) &&
        /\.home-view\s*\{[^}]*margin-right:\s*calc\(-1 \* var\(--rail-gutter\)\)/.test(css));

    // ---- price position in a card on a phone ----
    // At 520px and narrower the price drops under the name. With no offer to
    // share the row, space-between leaves a lone price at the left edge, so a
    // phone card pushes it over to the right where every other card has it.
    const phoneRules = (css.match(/@media \(max-width: 520px\) \{[\s\S]*?\r?\n\}/) || [''])[0];
    check('a lone price still sits at the right edge on a phone',
        /\.prod-price\s*\{[^}]*margin-left:\s*auto/.test(phoneRules),
        phoneRules.split('\n')[0]);

    // ---- category view ----
    $$('#sidebar-nav .nav-btn')[2].click();   // BEDDING PLANTS
    await wait(10);
    let cards = $$('#main-content .product-card');
    check('category view lists its two products', cards.length === 2, cards.length);
    check('products are sorted by name',
        cards.map(c => c.querySelector('.prod-name').textContent.trim()).join('|') === 'Geranium|Petunia',
        cards.map(c => c.querySelector('.prod-name').textContent.trim()));
    check('stock tint class applied',
        cards[0].className.indexOf('card-low') !== -1, cards[0].className);
    check('category class applied',
        cards[0].className.indexOf('cat-bedding-plants') !== -1, cards[0].className);
    check('offer text rendered',
        cards[0].querySelector('.prod-offer').textContent === 'Bundle of 4');
    // An offer shares the row with the price, so the price must stay the last
    // item whether or not there is one - that is what puts it on the right.
    check('the price is the last thing in every card row',
        cards.every(c => c.querySelector('.prod-meta').lastElementChild.className === 'prod-price'),
        cards.map(c => c.querySelector('.prod-meta').lastElementChild.className));
    check('comment rendered',
        cards[0].querySelector('.comment-label').textContent === 'New delivery Friday');
    check('A-Z rail visible in a category',
        $('#az-rail').classList.contains('visible'));
    check('A-Z rail has 26 letters', $$('#az-rail .az-letter').length === 26);

    // Picking a category from the open drawer shuts it, so the list is not
    // left underneath the panel.
    drawer.click();
    $$('#sidebar-nav .nav-btn')[2].click();   // BEDDING PLANTS
    await wait(10);
    check('picking a category shuts the drawer', !sidebar.classList.contains('open'));
    check('the drawer button follows the view',
        $('#nav-toggle-text').textContent === 'Bedding Plants',
        $('#nav-toggle-text').textContent);

    // ---- A-Z jump ----
    const gLetter = $$('#az-rail .az-letter').find(l => l.textContent === 'G');
    check('letter G is marked available', !!gLetter && gLetter.classList.contains('available'));
    gLetter.click();   // must not throw (scrollIntoView is stubbed)

    // The rail is a finger shortcut; the hidden select is the keyboard route.
    const jumpOptions = Array.prototype.map.call($('#az-select').options, o => o.value);
    check('the keyboard jump lists the letters on screen',
        jumpOptions[0] === '' && jumpOptions.indexOf('G') !== -1 && jumpOptions.indexOf('Q') === -1,
        jumpOptions);

    // ---- '#' names ----
    $$('#sidebar-nav .nav-btn')[3].click();   // SHRUBS
    await wait(10);
    check('names starting with a digit go under #',
        $$('#az-rail .az-letter')[0].textContent === '#',
        $$('#az-rail .az-letter').map(l => l.textContent).slice(0, 3));
    check('out of stock card tinted',
        $('#main-content .product-card').className.indexOf('card-out') !== -1);


    // ---- search ----
    const input = $('#main-search');
    const type = async value => {
        input.value = value;
        input.dispatchEvent(new window.Event('input', { bubbles: true }));
        await wait(280);   // debounce is 220ms
    };

    await type('shade');
    cards = $$('#main-content .product-card');
    check('search matches a variety tag', cards.length === 1, cards.length);
    check('matched variety is shown as a badge',
        cards.length === 1 && cards[0].querySelector('.prod-tag').textContent === 'Shade',
        cards.length ? (cards[0].querySelector('.prod-tag') || {}).textContent : '');
    check('clear button is visible while searching',
        $('#search-clear').classList.contains('visible'));

    await type('bundle');
    check('search matches the offer text', $$('#main-content .product-card').length === 1);

    await type('friday geranium');
    check('every word must match', $$('#main-content .product-card').length === 1);

    await type('PETUNIA');
    check('search is case-insensitive', $$('#main-content .product-card').length === 1);

    await type('zzz');
    check('no-results state shown', !!$('#main-content .empty-state'));

    await type('petuna');
    check('a single typo still finds the plant',
        $$('#main-content .product-card').length === 1,
        $$('#main-content .prod-name').map(n => n.textContent.trim()));

    await type('bedding');
    check('the category name is searched too',
        $$('#main-content .product-card').length === 2,
        $$('#main-content .prod-name').map(n => n.textContent.trim()));

    $('#search-clear').click();
    await wait(10);
    check('clearing the search returns home', !!$('#main-content .home-view'));
    check('search box is empty', input.value === '');

    // ---- PIN dialog ----
    $('#mgmt-btn').click();
    check('PIN dialog opens', $('#pin-modal').classList.contains('open'));

    $('#pin-login').click();
    await wait(10);
    check('empty PIN is rejected locally',
        $('#pin-error').hidden === false && /enter the PIN/i.test($('#pin-error').textContent));
    check('no request sent for an empty PIN', calls.fetch.length === 0);

    $('#pin-field').value = '0000';
    window.__nextStatus = 401;
    $('#pin-login').click();
    await wait(30);
    check('wrong PIN shows an error',
        /Incorrect PIN/i.test($('#pin-error').textContent), $('#pin-error').textContent);
    check('request went to the API',
        calls.fetch.length === 1 && calls.fetch[0].url.indexOf('/api/products') !== -1,
        calls.fetch.map(c => c.url));
    check('PIN is sent in the header',
        calls.fetch[0].options.headers['x-admin-pin'] === '0000');
    check('action is verify',
        JSON.parse(calls.fetch[0].options.body).action === 'verify');

    $('#pin-field').value = '1234';
    window.__nextStatus = 429;
    $('#pin-login').click();
    await wait(30);
    check('rate limiting message shown',
        /Too many attempts/i.test($('#pin-error').textContent), $('#pin-error').textContent);

    $('#pin-field').value = '1234';
    $('#pin-login').click();
    await wait(30);
    check('correct PIN is not kept in the page',
        window.sessionStorage.getItem('adminPin') === null);
    check('the server session is remembered for management',
        window.sessionStorage.getItem('adminSession') === '1');
    check('the shop page hands over to management', calls.navigations.length === 1, calls.navigations);


    $('#pin-cancel').click();
    check('PIN dialog closes', !$('#pin-modal').classList.contains('open'));

    // ---- category colours ----
    const Nursery = window.Nursery;
    check('a known category keeps its hand-picked colour',
        Nursery.categoryColor('Shrubs') === '#2e7d32', Nursery.categoryColor('Shrubs'));
    check('white text is used on the dark colours',
        Nursery.categoryInk('Shrubs') === '#fff', Nursery.categoryInk('Shrubs'));
    check('dark text is used on the pale colours',
        Nursery.categoryInk('Vegetables') === '#141414', Nursery.categoryInk('Vegetables'));

    const extra = ['Bonsai', 'Climbers', 'Ferns', 'Grasses', 'Herbs'];
    Nursery.setCategories(extra);
    const extraColours = extra.map(name => Nursery.categoryColor(name));
    check('every new category gets its own colour',
        new Set(extraColours).size === extra.length, extraColours);
    check('no new category falls back to one shared colour',
        extraColours.indexOf('#2e7d32') === -1, extraColours);

    const ferns = Nursery.categoryColor('Ferns');
    Nursery.setCategories(extra);          // as if the page had been reloaded
    check('a new category keeps its colour across reloads',
        Nursery.categoryColor('Ferns') === ferns, ferns);

    console.log('\nfailures: ' + summary());
    process.exit(summary() ? 1 : 0);
})();
