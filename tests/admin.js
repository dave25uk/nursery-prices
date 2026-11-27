const { makePage, check, wait, summary } = require('./harness');

(async () => {
    const { window, calls } = makePage('management.html', w => {
        w.sessionStorage.setItem('adminSession', '1');
    });

    await wait(80);
    if (!window.app || !window.app.data.length) {
        if (window.app) window.app.load();
        await wait(80);
    }

    const doc = window.document;
    const $ = sel => doc.querySelector(sel);
    const $$ = sel => Array.prototype.slice.call(doc.querySelectorAll(sel));
    const names = () => $$('#main-content .product-card .prod-name').map(n => n.textContent.trim());

    check('management page loads the products', window.app.data.length === 4, window.app.data.length);

    const navLabels = $$('#sidebar-nav .nav-btn').map(b => b.textContent.trim());
    check('sidebar offers new product / category / all stock',
        navLabels.slice(0, 3).join('|') === '+ New Product|+ New Category|VIEW ALL STOCK', navLabels);
    check('all categories listed',
        navLabels.slice(3).join('|') === 'BASKET PLANTS|BEDDING PLANTS|SHRUBS', navLabels);

    // The management page gets the same phone drawer from shared.js.
    $('#nav-toggle').click();
    check('the drawer opens on the management page',
        $('#sidebar').classList.contains('open') &&
        $('#nav-toggle').getAttribute('aria-expanded') === 'true');
    $('#nav-toggle').click();
    check('the drawer shuts again',
        !$('#sidebar').classList.contains('open') &&
        $('#nav-toggle').getAttribute('aria-expanded') === 'false');

    check('view all groups by category then name',
        names().join('|') === 'Fuchsia|Geranium|Petunia|2L Acer', names());
    check('category shown on the card in the all view',
        $$('#main-content .product-card .status-line')[0].textContent.indexOf('Basket Plants') === 0,
        $$('#main-content .product-card .status-line')[0].textContent);

    // ---- edit an existing product ----
    $$('#main-content .product-card')[0].click();
    await wait(10);
    check('tapping a card opens the editor', $('#edit-modal').classList.contains('open'));
    check('editor is titled Edit Product', $('#edit-title').textContent === 'Edit Product');
    check('name is filled in', $('#edit-name').value === 'Fuchsia');
    check('category is selected', $('#edit-cat').value === 'Basket Plants');
    check('price is filled in', $('#edit-price').value === '2.00');
    check('stock dropdown defaults to in stock', $('#edit-stock').value === '');
    check('one row per variety', $$('.edit-tag-item').length === 2,
        $$('.edit-tag-item').map(i => i.value));
    check('delete button is offered', $('#delete-btn').hidden === false);

    $('#edit-price').value = '2.50';
    $('#save-btn').click();
    await wait(60);

    const update = calls.fetch[calls.fetch.length - 1];
    const updateBody = update ? JSON.parse(update.options.body) : {};
    check('update is posted to the API', !!update && update.url.indexOf('/api/products') !== -1);
    check('update sends the row id', updateBody.id === '44444444-4444-4444-4444-444444444444', updateBody.id);
    check('update sends the new price', updateBody.product && updateBody.product.price === '2.50', updateBody.product);
    check('varieties are saved back as a list', updateBody.product && updateBody.product.tags === 'Trailing, Shade',
        updateBody.product && updateBody.product.tags);
    check('the write relies on the session cookie, not the PIN',
        !update.options.headers['x-admin-pin'] && update.options.credentials === 'same-origin',
        update.options);
    check('editor closes after saving', !$('#edit-modal').classList.contains('open'));
    check('a confirmation toast is shown', $('#toast').classList.contains('visible'));

    // ---- add a product ----
    $$('#sidebar-nav .nav-btn')[0].click();
    await wait(10);
    check('new product opens a blank editor', $('#edit-title').textContent === 'New Product');
    check('delete is hidden for a new product', $('#delete-btn').hidden === true);
    check('one empty variety row', $$('.edit-tag-item').length === 1 && $$('.edit-tag-item')[0].value === '');

    const before = calls.fetch.length;
    $('#save-btn').click();
    await wait(20);
    check('a nameless product is refused', calls.alerts.length === 1 &&
        /product name/i.test(calls.alerts[0]), calls.alerts);
    check('nothing was sent', calls.fetch.length === before);

    $('#edit-name').value = 'Lavender';
    $('#edit-price').value = '4 for 10';
    $('#edit-stock').value = 'Low Stock';
    $('#save-btn').click();
    await wait(60);

    const create = calls.fetch[calls.fetch.length - 1];
    const createBody = create ? JSON.parse(create.options.body) : {};
    check('create is posted', createBody.action === 'create', createBody.action);
    check('create carries the typed values',
        createBody.product && createBody.product.name === 'Lavender' &&
        createBody.product.price === '4 for 10' && createBody.product.stock === 'Low Stock',
        createBody.product);
    check('create uses the selected category', createBody.product.category === 'Basket Plants',
        createBody.product.category);

    // ---- new category ----
    $$('#sidebar-nav .nav-btn')[1].click();
    await wait(10);
    check('new category dialog opens', $('#cat-modal').classList.contains('open'));

    $('#cat-confirm').click();
    await wait(10);
    check('an empty category name is refused',
        $('#cat-error').hidden === false, $('#cat-error').textContent);

    $('#cat-name').value = 'Trees';
    $('#cat-confirm').click();
    await wait(10);
    check('category dialog closes', !$('#cat-modal').classList.contains('open'));
    check('product form opens with the new category', $('#edit-modal').classList.contains('open'));
    check('new category is preselected', $('#edit-cat').value === 'Trees', $('#edit-cat').value);
    check('the new category is offered in the dropdown',
        Array.prototype.map.call($('#edit-cat').options, o => o.value).indexOf('Trees') !== -1);
    $('#cancel-btn').click();

    // ---- duplicate warning ----
    window.app.openModal(null);
    $('#edit-name').value = 'fuchsia';
    $('#edit-price').value = '2.00';
    const confirmsBefore = calls.confirms.length;
    $('#save-btn').click();
    await wait(40);
    check('duplicate names are queried', calls.confirms.length > confirmsBefore &&
        /already exists/i.test(calls.confirms[confirmsBefore]), calls.confirms);
    await wait(40);

    // ---- search ----
    const input = $('#main-search');
    input.value = 'shade';
    input.dispatchEvent(new window.Event('input', { bubbles: true }));
    await wait(280);
    check('search finds a product by variety', $$('#main-content .product-card').length === 1,
        $$('#main-content .product-card').length);

    $('#search-clear').click();
    await wait(20);
    check('clearing the search restores the full list', $$('#main-content .product-card').length === 4,
        $$('#main-content .product-card').length);

    // ---- keyboard: Enter on a card opens the editor, as with a tap ----
    const firstCard = $$('#main-content .product-card')[0];
    firstCard.focus();
    firstCard.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await wait(10);
    check('a card opens from the keyboard', $('#edit-modal').classList.contains('open'));
    check('the keyboard card is the one that opened',
        window.app.editingId === firstCard.dataset.id, window.app.editingId);
    $('#cancel-btn').click();

    // ---- delete (undone from the toast, with no confirm box) ----
    $$('#main-content .product-card')[0].click();
    await wait(10);
    const rowsBefore = calls.fetch.length;
    const confirmsBeforeDelete = calls.confirms.length;
    $('#delete-btn').click();
    await wait(60);
    const remove = calls.fetch[calls.fetch.length - 1];
    const removeBody = remove ? JSON.parse(remove.options.body) : {};
    check('delete does not stop at a confirm box',
        calls.confirms.length === confirmsBeforeDelete, calls.confirms);
    check('delete is posted with the row id',
        calls.fetch.length > rowsBefore && removeBody.action === 'delete' &&
        removeBody.id === '44444444-4444-4444-4444-444444444444', removeBody);
    check('editor closes after deleting', !$('#edit-modal').classList.contains('open'));
    check('the toast offers an undo',
        $('#toast-action').hidden === false && /undo/i.test($('#toast-action').textContent),
        $('#toast-action').textContent);

    const beforeUndo = calls.fetch.length;
    $('#toast-action').click();
    await wait(60);
    const undo = calls.fetch[calls.fetch.length - 1];
    const undoBody = undo ? JSON.parse(undo.options.body) : {};
    check('undo puts the product back',
        calls.fetch.length > beforeUndo && undoBody.action === 'create' &&
        undoBody.product.name === 'Fuchsia' && undoBody.product.category === 'Basket Plants',
        undoBody);

    // ---- rejection handling ----
    window.app.openModal(null);
    $('#edit-name').value = 'Rose';
    $('#edit-price').value = '9.00';
    window.__nextStatus = 500;
    $('#save-btn').click();
    await wait(60);
    check('a server error is reported to the user',
        calls.alerts.some(m => /could not be saved/i.test(m)), calls.alerts);
    $('#cancel-btn').click();

    // ---- logout ----
    $('#logout-btn').click();
    await wait(30);
    check('logging out clears the session marker',
        window.sessionStorage.getItem('adminSession') === null);
    check('logging out clears the cookie server side',
        calls.fetch[calls.fetch.length - 1].url.indexOf('/api/products') !== -1 &&
        JSON.parse(calls.fetch[calls.fetch.length - 1].options.body).action === 'logout');

    check('logging out returns to the shop page', calls.navigations.length === 1, calls.navigations);

    // ---- a cookie that expires while the page is open ----
    window.sessionStorage.setItem('adminSession', '1');
    window.app.openModal(null);
    $('#edit-name').value = 'Rose';
    $('#edit-price').value = '9.00';
    const navsBefore = calls.navigations.length;
    const alertsBefore = calls.alerts.length;
    window.__nextStatus = 401;
    $('#save-btn').click();
    await wait(60);
    check('a 401 sends you back to the shop page',
        calls.navigations.length === navsBefore + 1, calls.navigations);
    check('a 401 says the login has expired',
        calls.alerts.length > alertsBefore &&
        /expired/i.test(calls.alerts[calls.alerts.length - 1]), calls.alerts);
    check('the marker is dropped on the way out',
        window.sessionStorage.getItem('adminSession') === null);


    console.log('\nfailures: ' + summary());
    process.exit(summary() ? 1 : 0);
})();

