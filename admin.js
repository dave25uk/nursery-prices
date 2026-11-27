/* Management page - add / edit / delete products.
 * Requires config.js, shared.js and vendor/supabase.js (all loaded with defer).
 * Reads use the public anon key; every write goes through the PIN-protected
 * /api/products endpoint, which answers with an HttpOnly session cookie. */
(function () {
    'use strict';

    const {
        escapeHtml, categoryClass, categoryColor, stockClass, debounce, formatUpdated,
        parseTags, searchProducts, sidebarButton, openDialog, closeDialog, announce,
        setCategories, initNav, setNavLabel
    } = window.Nursery;

    const cfg = window.NURSERY_CONFIG || {};
    const CACHE_KEY = 'nursery_data';
    const SESSION_KEY = 'adminSession';
    const UNDO_MS = 8000;

    let supabaseClient = null;
    try {
        if (!window.supabase) throw new Error('supabase-js failed to load');
        supabaseClient = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
    } catch (error) {
        console.error('Supabase could not start:', error);
    }

    /* The page holds no secret: proof of login is the HttpOnly cookie the API
     * set when the PIN was accepted. If that has gone, the only honest thing to
     * do is ask for the PIN again.
     *
     * The sessionStorage marker proves nothing - it is only a note that this tab
     * was let in once, which is enough to tell "the session expired" apart from
     * "this browser is throwing cookies away". */
    function endSession(message) {
        let wasLetIn = false;
        try {
            wasLetIn = sessionStorage.getItem(SESSION_KEY) === '1';
            sessionStorage.removeItem(SESSION_KEY);
        } catch (error) { /* private mode */ }

        if (message) {
            window.alert(wasLetIn ? message : message + ' Cookies look blocked in this browser.');
        }

        window.location.replace('index.html');
    }

    function isExpired(response) {
        return response.status === 401;
    }

    async function adminPost(payload) {
        let response;
        try {
            response = await window.Nursery.fetchWithTimeout('/api/products', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
        } catch (error) {
            throw new Error('Could not reach the server. Check the connection and try again.');
        }

        if (isExpired(response)) {
            endSession('Your login has expired. Please enter the PIN again.');
            throw new Error('Unauthorized');
        }

        if (!response.ok) {
            let message = 'The change could not be saved (error ' + response.status + ').';
            try {
                const body = await response.json();
                if (body && body.error) message = body.error;
            } catch (error) {
                /* response had no JSON body - keep the generic message */
            }
            throw new Error(message);
        }

        try {
            return await response.json();
        } catch (error) {
            return {};
        }
    }

    const app = {
        data: [],
        categories: [],
        currentView: 'all',
        currentCategory: '',
        editingId: null,
        pendingCategory: '',
        lastUpdated: '',
        busy: false,
        searchSoon: null,
        toastTimer: null,
        undo: null,

        /* ----------------------------- start-up ----------------------------- */

        init() {
            if (sessionStorage.getItem(SESSION_KEY) !== '1') {
                window.location.replace('index.html');
                return;
            }
            this.searchSoon = debounce(this.handleSearch.bind(this), 220);
            this.bindEvents();
            this.checkSession();
            this.load();
        },

        /* The cookie is HttpOnly, so the page cannot look at it; ask the API
         * whether it is still good before showing a form that cannot save. */
        async checkSession() {
            try {
                await adminPost({ action: 'session' });
            } catch (error) {
                /* adminPost has already redirected the page if it is gone. */
            }
        },

        async load() {
            const container = document.getElementById('main-content');

            try {
                if (!supabaseClient) throw new Error('supabase-js failed to load');
                const { data, error } = await supabaseClient.from('products').select('*');
                if (error) throw error;

                this.data = Array.isArray(data) ? data : [];
                this.lastUpdated = formatUpdated(this.data);
                this.processCategories();
                this.writeCache();
                this.refresh();
            } catch (error) {
                console.error('Products could not be loaded', error);
                if (container) {
                    container.innerHTML = '<div class="empty-state">' +
                        '<span class="empty-icon" aria-hidden="true">⚠️</span>Could not load the products' +
                        '<small>Check the connection, then reload the page.</small></div>';
                }
            }
        },

        /* Keep the shop's offline copy in step after every change. */
        writeCache() {
            try {
                localStorage.setItem(CACHE_KEY, JSON.stringify(this.data));
                localStorage.setItem('last_updated_time', this.lastUpdated);
            } catch (error) {
                console.warn('The shop offline copy could not be updated', error);
            }
        },

        processCategories() {
            const seen = new Set();
            this.data.forEach(product => {
                if (product && product.category) seen.add(product.category);
            });
            this.categories = Array.from(seen).sort((a, b) => a.localeCompare(b));
            setCategories(this.categories);
        },

        refresh() {
            this.renderSidebar();
            if (this.currentView === 'search') {
                this.handleSearch();
            } else if (this.currentView === 'all' || this.categories.indexOf(this.currentView) === -1) {
                this.renderAll();
            } else {
                this.renderCategory(this.currentView);
            }
        },

        /* ----------------------------- rendering ---------------------------- */

        renderSidebar() {
            const nav = document.getElementById('sidebar-nav');
            if (!nav) return;

            const scrollLeft = nav.scrollLeft;

            /* Order matters: the two "add" buttons and "view all" come first so
             * they are always the first two taps on a tablet, then categories. */
            let html = sidebarButton('+ New Product', { action: 'new-product', extra: 'add-btn' });
            html += sidebarButton('+ New Category', { action: 'new-category', extra: 'add-btn add-cat-btn' });
            html += sidebarButton('VIEW ALL STOCK', {
                action: 'all',
                extra: 'home-btn',
                active: this.currentView === 'all'
            });

            this.categories.forEach(category => {
                html += sidebarButton(String(category).toUpperCase(), {
                    action: 'category',
                    category: category,
                    active: this.currentView === category
                });
            });

            nav.innerHTML = html;
            nav.scrollLeft = scrollLeft;
            this.revealActiveNav();
            setNavLabel(this.currentView);

            const caption = document.getElementById('sidebar-caption');
            if (caption) {
                caption.textContent = this.lastUpdated ? 'Updated ' + this.lastUpdated : '';
            }
        },

        revealActiveNav() {
            const nav = document.getElementById('sidebar-nav');
            const active = nav ? nav.querySelector('.nav-btn.active') : null;
            if (!nav || !active) return;
            if (nav.scrollWidth <= nav.clientWidth + 4) return;   // not a strip

            const view = nav.getBoundingClientRect();
            const box = active.getBoundingClientRect();

            if (box.left < view.left + 8) {
                nav.scrollLeft -= (view.left + 8 - box.left);
            } else if (box.right > view.right - 8) {
                nav.scrollLeft += (box.right - view.right + 8);
            }
        },

        renderAll() {
            this.currentView = 'all';
            this.clearSearchBox();

            /* Grouped by category then name, so the list reads like the shop's
             * own shelves rather than one long alphabet. */
            const products = this.data.slice().sort((a, b) => {
                const byCategory = String(a.category || '').localeCompare(String(b.category || ''));
                if (byCategory !== 0) return byCategory;
                return String(a.name || '').localeCompare(String(b.name || ''));
            });

            this.renderList(products, 'No products yet', 'Use "+ New Product" to add the first one.', true);
            this.renderSidebar();
        },

        renderCategory(category) {
            this.currentView = category;
            this.clearSearchBox();

            const products = this.data
                .filter(product => product.category === category)
                .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

            this.renderList(products, 'Nothing in this category', 'Add a product and choose this category.', false);
            this.renderSidebar();
        },

        renderList(products, emptyTitle, emptyMessage, showCategory) {
            const container = document.getElementById('main-content');
            if (!container) return;

            if (!products.length) {
                container.innerHTML = '<div class="empty-state">' +
                    '<span class="empty-icon" aria-hidden="true">🌿</span>' +
                    escapeHtml(emptyTitle || 'Nothing found') +
                    (emptyMessage ? '<small>' + escapeHtml(emptyMessage) + '</small>' : '') +
                    '</div>';
                return;
            }

            container.innerHTML = '<div class="product-list">' +
                products.map(product => this.card(product, showCategory)).join('') +
                '</div>';
        },

        /* Every card is a button in the management page: tapping it opens the
         * edit form for that product. */
        card(product, showCategory) {
            const name = product.name || '';
            const tag = product.matchedTag
                ? '<div class="prod-tag">' + escapeHtml(product.matchedTag) + '</div>'
                : '';
            const offer = product.offer
                ? '<span class="prod-offer">' + escapeHtml(product.offer) + '</span>'
                : '';
            const stock = product.stock
                ? '<span class="stock-label">' + escapeHtml(product.stock) + '</span>'
                : '';
            const comment = product.comments
                ? '<span class="comment-label">' + escapeHtml(product.comments) + '</span>'
                : '';
            const category = showCategory && product.category
                ? '<span class="category-label">' + escapeHtml(product.category) + '</span>'
                : '';
            const status = category + stock + comment;
            const pencil = '<span class="edit-pencil" aria-hidden="true">&#9998;</span>';

            return '<div class="product-card is-editable ' + stockClass(product.stock) + ' ' +
                categoryClass(product.category) + '" data-action="edit" data-id="' +
                escapeHtml(product.id) + '" role="button" tabindex="0" style="--cat:' +
                categoryColor(product.category) + '">' +
                '<div class="prod-main">' +
                '<div class="prod-row">' +
                '<div class="prod-name">' + escapeHtml(name) + tag + '</div>' +
                '<div class="prod-meta">' + offer +
                '<div class="prod-price">' + escapeHtml(product.price || '') + '</div>' +
                '</div>' +
                '</div>' +
                (status ? '<div class="status-line">' + status + '</div>' : '') +
                '</div>' + pencil +
                '</div>';
        },

        /* ------------------------------ searching --------------------------- */

        /* Same ranking and typo tolerance as the shop, from shared.js. */
        search(query) {
            return searchProducts(this.data, query);
        },

        handleSearch() {
            const input = document.getElementById('main-search');
            const query = input ? input.value.trim() : '';
            this.toggleClearButton(query);

            if (!query) {
                this.renderAll();
                return;
            }

            this.currentView = 'search';
            const results = this.search(query);

            this.renderList(results, 'No matches for "' + query + '"',
                'Try part of a plant name, a variety, or a keyword such as "shade".', true);
            this.renderSidebar();

            announce(results.length
                ? results.length + (results.length === 1 ? ' product found' : ' products found')
                : 'No products found for ' + query);
        },

        toggleClearButton(query) {
            const clear = document.getElementById('search-clear');
            if (clear) clear.classList.toggle('visible', !!query);
        },

        clearSearchBox() {
            const input = document.getElementById('main-search');
            if (input) input.value = '';
            this.toggleClearButton('');
        },

        clearSearch() {
            this.clearSearchBox();
            this.renderAll();
            const input = document.getElementById('main-search');
            if (input) input.blur();
        },

        /* ----------------------------- edit dialog -------------------------- */

        findProduct(id) {
            return this.data.find(product => String(product.id) === String(id)) || null;
        },

        /* The table's own vocabulary: openModal(null) is a new product,
         * openModal(id) edits that one. */
        openModal(id) {
            if (id === null || id === undefined) this.openNew();
            else this.openEdit(id);
        },

        openEdit(id) {
            const product = this.findProduct(id);

            if (!product) {
                this.showToast('That product is no longer in the list.', null);
                this.load();
                return;
            }

            this.editingId = product.id;
            this.pendingCategory = '';
            this.setBusy(false);

            const title = document.getElementById('edit-title');
            if (title) title.textContent = 'Edit Product';

            this.fillCategorySelect(product.category);
            this.setValue('edit-name', product.name);
            this.setValue('edit-price', product.price);
            this.setValue('edit-offer', product.offer);
            this.setStock(product.stock);
            this.setValue('edit-comments', product.comments);
            this.renderTags(parseTags(product.tags));

            const remove = document.getElementById('delete-btn');
            if (remove) remove.hidden = false;

            openDialog(document.getElementById('edit-modal'));
        },

        openNew() {
            this.editingId = null;
            this.setBusy(false);

            const title = document.getElementById('edit-title');
            if (title) title.textContent = 'New Product';

            /* Pre-select the category the user is looking at, or the one they
             * have just created, so the usual case is one tap fewer. */
            let category = this.pendingCategory;
            if (!category && this.currentView !== 'all' && this.currentView !== 'search') {
                category = this.currentView;
            }
            if (!category) category = this.categories[0] || '';

            this.fillCategorySelect(category);
            this.setValue('edit-name', '');
            this.setValue('edit-price', '');
            this.setValue('edit-offer', '');
            this.setStock('');
            this.setValue('edit-comments', '');
            this.renderTags(['']);   // one blank row to type into

            const remove = document.getElementById('delete-btn');
            if (remove) remove.hidden = true;

            openDialog(document.getElementById('edit-modal'));
        },

        closeEdit() {
            closeDialog(document.getElementById('edit-modal'));
            this.editingId = null;
            this.setBusy(false);
        },

        /* Keep Escape and the backdrop consistent with the Cancel button. */
        onEditClosed() {
            this.editingId = null;
            this.setBusy(false);
        },

        setValue(id, value) {
            const field = document.getElementById(id);
            if (field) field.value = value === null || value === undefined ? '' : value;
        },

        getValue(id) {
            const field = document.getElementById(id);
            return field ? field.value.trim() : '';
        },

        setStock(stock) {
            const select = document.getElementById('edit-stock');
            if (select) select.value = stock || '';
        },

        fillCategorySelect(selected) {
            const select = document.getElementById('edit-cat');
            if (!select) return;

            /* A category that has just been typed in is not in this.categories
             * yet (categories come from the products), so include it by hand or
             * the select would silently drop the choice. */
            const list = this.categories.slice();
            if (this.pendingCategory && list.indexOf(this.pendingCategory) === -1) {
                list.push(this.pendingCategory);
                list.sort((a, b) => a.localeCompare(b));
            }

            const options = ['<option value="">- choose -</option>'];
            list.forEach(category => {
                options.push('<option value="' + escapeHtml(category) + '">' +
                    escapeHtml(category) + '</option>');
            });
            options.push('<option value="__new__">+ Add new category...</option>');

            select.innerHTML = options.join('');
            select.value = selected || '';
        },

        /* ------------------------------ varieties --------------------------- */

        renderTags(tags) {
            const container = document.getElementById('tags-container');
            if (!container) return;
            container.innerHTML = '';
            (tags || []).forEach(tag => this.addTagRow(tag));
            this.updateTagPlaceholders();
        },

        addTagRow(value) {
            const container = document.getElementById('tags-container');
            if (!container) return;

            const row = document.createElement('div');
            row.className = 'tag-input-row';
            row.innerHTML =
                '<input type="text" class="edit-tag-item" maxlength="60" autocomplete="off" ' +
                'placeholder="e.g. Surfinia">' +
                '<button type="button" class="tag-remove" aria-label="Remove variety">&#10005;</button>';
            container.appendChild(row);

            const input = row.querySelector('.edit-tag-item');
            if (input) input.value = value || '';
        },

        /* Screen readers hear the position, and the placeholder stops being
         * repeated for every row. */
        updateTagPlaceholders() {
            const container = document.getElementById('tags-container');
            if (!container) return;
            const rows = container.querySelectorAll('.edit-tag-item');
            rows.forEach((input, index) => {
                input.setAttribute('aria-label', 'Variety ' + (index + 1));
            });
        },

        collectTags() {
            const container = document.getElementById('tags-container');
            if (!container) return '';

            return Array.from(container.querySelectorAll('.edit-tag-item'))
                .map(input => input.value.trim())
                .filter(Boolean)
                .join(', ');
        },

        /* -------------------------------- saving ---------------------------- */

        formValues() {
            return {
                category: this.getValue('edit-cat'),
                name: this.getValue('edit-name'),
                price: this.getValue('edit-price'),
                offer: this.getValue('edit-offer'),
                stock: this.getValue('edit-stock'),
                comments: this.getValue('edit-comments'),
                tags: this.collectTags()
            };
        },

        async save() {
            if (this.busy) return;

            const product = this.formValues();

            if (!product.name) { window.alert('Please enter a product name.'); return; }
            if (!product.price) { window.alert('Please enter a price.'); return; }
            if (!product.category || product.category === '__new__') {
                window.alert('Please choose a category.');
                return;
            }

            /* The same variety twice in one list is usually a typo, but the
             * shop does stock one plant in two sizes, so ask rather than refuse. */
            const clash = this.data.find(other =>
                String(other.name || '').trim().toLowerCase() === product.name.toLowerCase() &&
                (this.editingId === null || String(other.id) !== String(this.editingId)));

            if (clash && !window.confirm('"' + product.name + '" already exists in ' +
                (clash.category || 'another category') + '. Save it anyway?')) {
                return;
            }

            this.setBusy(true);

            try {
                if (this.editingId !== null) {
                    await adminPost({ action: 'update', id: this.editingId, product: product });
                    this.showToast('Saved "' + product.name + '"', null);
                } else {
                    await adminPost({ action: 'create', product: product });
                    this.showToast('Added "' + product.name + '"', null);
                }

                this.closeEdit();
                await this.load();
            } catch (error) {
                if (error.message !== 'Unauthorized') {
                    window.alert('The change could not be saved. ' + error.message);
                }
                this.setBusy(false);
            }
        },

        /* Deleting asks for nothing up front - the product is restored from the
         * toast if it was a mistake. A confirm() box on a tablet is read as
         * "tap OK" within a second, so it protects nothing. */
        async remove() {
            if (this.busy || this.editingId === null) return;

            const product = this.findProduct(this.editingId);
            if (!product) return;

            const snapshot = {
                name: product.name || '',
                price: product.price || '',
                category: product.category || '',
                offer: product.offer || '',
                stock: product.stock || '',
                comments: product.comments || '',
                tags: product.tags || ''
            };

            this.setBusy(true);

            try {
                await adminPost({ action: 'delete', id: product.id });
                this.closeEdit();
                await this.load();
                this.showUndo('Deleted "' + snapshot.name + '"', snapshot);
            } catch (error) {
                if (error.message !== 'Unauthorized') {
                    window.alert('The product could not be deleted. ' + error.message);
                }
                this.setBusy(false);
            }
        },

        async undoDelete() {
            const product = this.undo;
            if (!product) return;

            this.undo = null;
            this.hideToast();

            try {
                await adminPost({ action: 'create', product: product });
                this.showToast('Restored "' + product.name + '"', null);
                await this.load();
            } catch (error) {
                if (error.message !== 'Unauthorized') {
                    window.alert('The change could not be saved. ' + error.message);
                }
            }
        },

        setBusy(busy) {
            this.busy = !!busy;

            const save = document.getElementById('save-btn');
            if (save) {
                save.disabled = this.busy;
                save.textContent = this.busy ? 'Saving...' : 'Save Product';
            }

            const remove = document.getElementById('delete-btn');
            if (remove) remove.disabled = this.busy;
        },

        /* -------------------------------- toasts ---------------------------- */

        showToast(message, action, duration) {
            const toast = document.getElementById('toast');
            if (!toast) return;

            const text = document.getElementById('toast-text');
            const button = document.getElementById('toast-action');

            if (text) text.textContent = message;

            if (button) {
                button.hidden = !action;
                button.textContent = action ? action.label : '';
                button.onclick = action
                    ? () => { this.hideToast(); action.handler(); }
                    : null;
            }

            toast.classList.add('visible');
            clearTimeout(this.toastTimer);
            this.toastTimer = setTimeout(() => this.hideToast(), duration || 2200);
        },

        showUndo(message, product) {
            this.undo = product;
            this.showToast(message, {
                label: 'Undo',
                handler: () => this.undoDelete()
            }, UNDO_MS);
        },

        hideToast() {
            const toast = document.getElementById('toast');
            if (toast) toast.classList.remove('visible');
            clearTimeout(this.toastTimer);
            this.toastTimer = null;
        },

        /* ---------------------------- new category -------------------------- */

        openCategory() {
            const field = document.getElementById('cat-name');
            const error = document.getElementById('cat-error');

            if (field) field.value = '';
            if (error) { error.hidden = true; error.textContent = ''; }

            openDialog(document.getElementById('cat-modal'));
            if (field) setTimeout(() => field.focus(), 60);
        },

        closeCategory() {
            closeDialog(document.getElementById('cat-modal'));
        },

        showCatError(message) {
            const error = document.getElementById('cat-error');
            if (!error) return;
            error.textContent = message;
            error.hidden = false;
        },

        confirmCategory() {
            const name = this.getValue('cat-name');

            if (!name) {
                this.showCatError('Please enter a category name.');
                return;
            }

            const existing = this.categories.find(category => category.toLowerCase() === name.toLowerCase());
            if (existing) {
                this.showCatError('"' + existing + '" is already in the list.');
                return;
            }

            this.pendingCategory = name;
            this.closeCategory();

            const modal = document.getElementById('edit-modal');
            if (modal && modal.classList.contains('open')) {
                this.fillCategorySelect(name);
            } else {
                this.openNew();
            }

            announce(name + ' will be created when the product is saved.');
        },

        /* ------------------------------- session ---------------------------- */

        async logout() {
            try {
                await adminPost({ action: 'logout' });
            } catch (error) {
                /* The cookie may already have expired - that is fine. */
            }
            try { sessionStorage.removeItem(SESSION_KEY); } catch (error) { /* private mode */ }
            window.location.replace('index.html');
        },

        /* ------------------------------- events ----------------------------- */

        bindEvents() {
            initNav();

            const input = document.getElementById('main-search');
            if (input) {
                input.addEventListener('input', () => this.searchSoon());
                input.addEventListener('keydown', event => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        this.handleSearch();
                    }
                });
            }

            const clear = document.getElementById('search-clear');
            if (clear) clear.addEventListener('click', () => this.clearSearch());

            const nav = document.getElementById('sidebar-nav');
            if (nav) {
                nav.addEventListener('click', event => {
                    const button = event.target.closest('button[data-action]');
                    if (!button) return;

                    switch (button.dataset.action) {
                        case 'all':
                            this.renderAll();
                            break;
                        case 'category':
                            this.renderCategory(button.dataset.cat);
                            break;
                        case 'new-product':
                            this.pendingCategory = '';
                            this.openNew();
                            break;
                        case 'new-category':
                            this.openCategory();
                            break;
                        default:
                            break;
                    }
                });
            }

            /* A card is the edit button. */
            const content = document.getElementById('main-content');
            if (content) {
                content.addEventListener('click', event => {
                    const card = event.target.closest('[data-action="edit"]');
                    if (card) this.openEdit(card.dataset.id);
                });
                content.addEventListener('keydown', event => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    const card = event.target.closest('[data-action="edit"]');
                    if (!card) return;
                    event.preventDefault();
                    this.openEdit(card.dataset.id);
                });
            }

            const save = document.getElementById('save-btn');
            if (save) save.addEventListener('click', () => this.save());

            const remove = document.getElementById('delete-btn');
            if (remove) remove.addEventListener('click', () => this.remove());

            const cancel = document.getElementById('cancel-btn');
            if (cancel) cancel.addEventListener('click', () => this.closeEdit());

            const addTag = document.getElementById('add-tag-btn');
            if (addTag) {
                addTag.addEventListener('click', () => {
                    this.addTagRow('');
                    const inputs = document.querySelectorAll('#tags-container .edit-tag-item');
                    if (inputs.length) inputs[inputs.length - 1].focus();
                });
            }

            const tags = document.getElementById('tags-container');
            if (tags) {
                tags.addEventListener('click', event => {
                    const button = event.target.closest('.tag-remove');
                    if (!button) return;
                    const row = button.closest('.tag-input-row');
                    if (row) row.remove();
                });
            }

            const category = document.getElementById('edit-cat');
            if (category) {
                category.addEventListener('change', () => {
                    if (category.value === '__new__') this.openCategory();
                });
            }

            const catCancel = document.getElementById('cat-cancel');
            if (catCancel) catCancel.addEventListener('click', () => this.closeCategory());

            const catConfirm = document.getElementById('cat-confirm');
            if (catConfirm) catConfirm.addEventListener('click', () => this.confirmCategory());

            const catName = document.getElementById('cat-name');
            if (catName) {
                catName.addEventListener('keydown', event => {
                    if (event.key !== 'Enter') return;
                    event.preventDefault();
                    this.confirmCategory();
                });
            }

            const back = document.getElementById('back-btn');
            if (back) back.addEventListener('click', () => { window.location.assign('index.html'); });

            const logout = document.getElementById('logout-btn');
            if (logout) logout.addEventListener('click', () => this.logout());

            const editModal = document.getElementById('edit-modal');
            if (editModal) editModal.addEventListener('close', () => this.onEditClosed());

            const catModal = document.getElementById('cat-modal');
            if (catModal) catModal.addEventListener('close', () => catModal.classList.remove('open'));
        }
    };

    window.app = app;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => app.init());
    } else {
        app.init();
    }
})();
