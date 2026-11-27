/* Management page - add / edit / delete products.
 * Requires config.js, shared.js and vendor/supabase.js (all loaded with defer).
 * Reads use the public anon key; every write goes through the PIN-protected
 * /api/products endpoint. */
(function () {
    'use strict';

    const { escapeHtml, categoryClass, stockClass, firstLetter, debounce, formatUpdated, parseTags } = window.Nursery;
    const cfg = window.NURSERY_CONFIG || {};
    const CACHE_KEY = 'nursery_data';
    const PIN_KEY = 'adminPin';

    let supabaseClient = null;
    try {
        if (!window.supabase) throw new Error('supabase-js failed to load');
        supabaseClient = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
    } catch (error) {
        console.error('Supabase could not start:', error);
    }

    /* Every write: POST to the API with the PIN from sessionStorage. */
    async function adminPost(payload) {
        const pin = sessionStorage.getItem(PIN_KEY) || '';

        let response;
        try {
            response = await window.Nursery.fetchWithTimeout('/api/products', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-admin-pin': pin
                },
                body: JSON.stringify(payload)
            });
        } catch (error) {
            throw new Error('Could not reach the server. Check the connection and try again.');
        }

        if (response.status === 401) {
            sessionStorage.removeItem(PIN_KEY);
            window.alert('Your PIN was rejected. Please log in again.');
            window.location.replace('index.html');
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

        /* ----------------------------- start-up ----------------------------- */

        init() {
            if (!sessionStorage.getItem(PIN_KEY)) {
                window.location.replace('index.html');
                return;
            }
            this.searchSoon = debounce(this.handleSearch.bind(this), 220);
            this.bindEvents();
            this.load();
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
                        '<span class="empty-icon">⚠️</span>Could not load the products' +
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

            const scroller = nav.closest('.sidebar');
            const scrollTop = scroller ? scroller.scrollTop : 0;

            let html = '<button type="button" class="nav-btn" data-action="new-product">+ New Product</button>' +
                '<button type="button" class="nav-btn" data-action="new-category">+ New Category</button>' +
                '<button type="button" class="nav-btn home-btn ' +
                (this.currentView === 'all' ? 'active' : '') + '" data-action="all">VIEW ALL STOCK</button>';

            this.categories.forEach(category => {
                const active = this.currentView === category ? 'active' : '';
                html += '<button type="button" class="nav-btn ' + categoryClass(category) + ' ' + active +
                    '" data-action="category" data-cat="' + escapeHtml(category) + '">' +
                    escapeHtml(String(category).toUpperCase()) + '</button>';
            });

            nav.innerHTML = html;
            if (scroller) scroller.scrollTop = scrollTop;
            this.revealActiveNav();

            const caption = document.getElementById('sidebar-caption');
            if (caption) {
                caption.textContent = this.lastUpdated ? 'Last updated: ' + this.lastUpdated : '';
            }
        },

        /* In the compact layout the categories are a horizontal strip, so the
         * active button can end up off screen. Scroll it back in, keeping clear
         * of the pinned back / log-out buttons on the right. */
        revealActiveNav() {
            const nav = document.getElementById('sidebar-nav');
            const scroller = nav ? nav.closest('.sidebar') : null;
            const active = nav ? nav.querySelector('.nav-btn.active') : null;
            if (!scroller || !active) return;
            if (scroller.scrollWidth <= scroller.clientWidth + 4) return;   // not a strip

            let right = scroller.getBoundingClientRect().right - 8;
            const footer = scroller.querySelector('.sidebar-footer');
            if (footer && window.getComputedStyle(footer).position === 'sticky') {
                right -= (footer.getBoundingClientRect().width + 12);
            }

            const view = scroller.getBoundingClientRect();
            const box = active.getBoundingClientRect();

            if (box.left < view.left + 8) {
                scroller.scrollLeft -= (view.left + 8 - box.left);
            } else if (box.right > right) {
                scroller.scrollLeft += (box.right - right);
            }
        },

        renderAll() {
            this.currentView = 'all';
            this.currentCategory = '';
            this.clearSearchBox();

            const products = this.data.slice().sort((a, b) => {
                const byCategory = String(a.category || '').localeCompare(String(b.category || ''));
                return byCategory !== 0 ? byCategory : String(a.name || '').localeCompare(String(b.name || ''));
            });

            this.renderList(products, 'No products yet', 'Use "+ New Product" to add the first one.');
            this.renderSidebar();
        },

        renderCategory(category) {
            this.currentView = category;
            this.currentCategory = category;
            this.clearSearchBox();

            const products = this.data
                .filter(product => product.category === category)
                .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

            this.renderList(products, 'Nothing in this category yet',
                'Use "+ New Product" to add one.');
            this.renderSidebar();
        },

        renderList(products, emptyTitle, emptyMessage) {
            const container = document.getElementById('main-content');
            if (!container) return;

            if (!products.length) {
                container.innerHTML = '<div class="empty-state">' +
                    '<span class="empty-icon">🌿</span>' +
                    escapeHtml(emptyTitle || 'Nothing found') +
                    (emptyMessage ? '<small>' + escapeHtml(emptyMessage) + '</small>' : '') +
                    '</div>';
                return;
            }

            container.innerHTML = '<div class="product-list">' +
                products.map(product => this.card(product)).join('') +
                '</div>';
        },

        card(product) {
            const name = product.name || '';
            const offer = product.offer
                ? '<span class="prod-offer">' + escapeHtml(product.offer) + '</span>'
                : '';
            const stock = product.stock
                ? '<span class="stock-label">' + escapeHtml(product.stock) + '</span>'
                : '';
            const category = this.currentView === 'all'
                ? '<span class="stock-label">' + escapeHtml(product.category || '') + '</span>'
                : '';
            const comment = product.comments
                ? '<span class="comment-label">' + escapeHtml(product.comments) + '</span>'
                : '';

            return '<div class="product-card ' + stockClass(product.stock) + ' ' +
                categoryClass(product.category) + '" data-id="' + escapeHtml(product.id) + '">' +
                '<div class="prod-main">' +
                '<div class="prod-row">' +
                '<div class="prod-name">' + escapeHtml(name) + '</div>' +
                '<div class="prod-meta">' + offer +
                '<div class="prod-price">' + escapeHtml(product.price || '') + '</div>' +
                '<span class="edit-pencil" aria-hidden="true">&#9998;</span>' +
                '</div>' +
                '</div>' +
                ((stock || category || comment)
                    ? '<div class="status-line">' + category + stock + comment + '</div>'
                    : '') +
                '</div>' +
                '</div>';
        },


        /* ------------------------------ searching --------------------------- */

        search(query) {
            const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
            if (!terms.length) return [];

            return this.data.filter(product => {
                const haystack = [product.name, product.tags, product.category,
                    product.offer, product.comments]
                    .map(value => String(value || ''))
                    .join(' \n ')
                    .toLowerCase();

                return terms.every(term => haystack.indexOf(term) !== -1);
            }).sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
        },

        handleSearch() {
            const input = document.getElementById('main-search');
            const query = input ? input.value.trim() : '';
            const clear = document.getElementById('search-clear');
            if (clear) clear.classList.toggle('visible', !!query);

            if (!query) {
                this.refreshListView();
                return;
            }

            this.currentView = 'search';
            this.renderList(this.search(query),
                'No matches for "' + query + '"',
                'Try part of the name, a variety or a keyword.');
            this.renderSidebar();
        },

        refreshListView() {
            if (this.currentCategory) this.renderCategory(this.currentCategory);
            else this.renderAll();
        },

        clearSearchBox() {
            const input = document.getElementById('main-search');
            if (input) input.value = '';
            const clear = document.getElementById('search-clear');
            if (clear) clear.classList.remove('visible');
        },

        clearSearch() {
            this.clearSearchBox();
            this.refreshListView();
            const input = document.getElementById('main-search');
            if (input) input.blur();
        },


        /* ---------------------------- edit dialog --------------------------- */

        findProduct(id) {
            return this.data.find(product => String(product.id) === String(id)) || null;
        },

        openModal(id) {
            const modal = document.getElementById('edit-modal');
            const select = document.getElementById('edit-cat');
            if (!modal || !select) return;

            this.editingId = (id === undefined || id === null) ? null : String(id);
            const product = this.editingId ? this.findProduct(this.editingId) : null;

            /* Categories: everything that exists, plus one that was just created
             * in the "new category" dialog and has no products yet. */
            const options = this.categories.slice();
            if (this.pendingCategory && options.indexOf(this.pendingCategory) === -1) {
                options.push(this.pendingCategory);
                options.sort((a, b) => a.localeCompare(b));
            }

            select.innerHTML = options.map(category =>
                '<option value="' + escapeHtml(category) + '">' + escapeHtml(category) + '</option>'
            ).join('');

            const wanted = product ? product.category : (this.pendingCategory || this.currentCategory);
            if (wanted && options.indexOf(wanted) !== -1) select.value = wanted;

            document.getElementById('edit-name').value = product ? (product.name || '') : '';
            document.getElementById('edit-offer').value = product ? (product.offer || '') : '';
            document.getElementById('edit-price').value = product ? (product.price || '') : '';
            document.getElementById('edit-comments').value = product ? (product.comments || '') : '';

            /* Older rows may store the words "In Stock" - treat that as blank. */
            let stock = product ? String(product.stock || '') : '';
            if (stock.toLowerCase() === 'in stock') stock = '';
            document.getElementById('edit-stock').value = stock;

            const tagsContainer = document.getElementById('tags-container');
            tagsContainer.innerHTML = '';
            const tags = product ? parseTags(product.tags) : [];
            if (tags.length) tags.forEach(tag => this.addTagField(tag));
            else this.addTagField('');

            document.getElementById('edit-title').textContent = product ? 'Edit Product' : 'New Product';
            document.getElementById('delete-btn').hidden = !product;

            this.pendingCategory = '';
            modal.classList.add('open');
        },

        closeModal() {
            const modal = document.getElementById('edit-modal');
            if (modal) modal.classList.remove('open');
            this.editingId = null;
        },

        /* Variety rows are built with the DOM rather than with HTML strings, so a
         * tag containing quotes or angle brackets cannot break the markup. */
        addTagField(value) {
            const container = document.getElementById('tags-container');
            if (!container) return null;

            const row = document.createElement('div');
            row.className = 'tag-input-row';

            const input = document.createElement('input');
            input.type = 'text';
            input.className = 'edit-tag-item';
            input.value = value || '';
            input.placeholder = 'e.g. Petunia';
            input.setAttribute('aria-label', 'Variety');

            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'tag-remove';
            remove.textContent = '\u2715';
            remove.setAttribute('aria-label', 'Remove variety');
            remove.addEventListener('click', () => {
                if (row.parentNode) row.parentNode.removeChild(row);
            });

            row.appendChild(input);
            row.appendChild(remove);
            container.appendChild(row);

            return input;
        },


        /* ------------------------------ saving ------------------------------ */

        readForm() {
            const value = id => {
                const element = document.getElementById(id);
                return element ? element.value.trim() : '';
            };

            const tags = Array.prototype.slice
                .call(document.querySelectorAll('.edit-tag-item'))
                .map(input => input.value.trim())
                .filter(Boolean);

            return {
                category: value('edit-cat'),
                name: value('edit-name'),
                offer: value('edit-offer'),
                price: value('edit-price'),
                stock: value('edit-stock'),
                comments: value('edit-comments'),
                tags: tags.join(', ')
            };
        },

        validate(values) {
            if (!values.category) return 'Please choose a category.';
            if (!values.name) return 'Please enter a product name.';
            if (values.name.length > 120) return 'The product name is too long (120 characters max).';
            if (!values.price) return 'Please enter a price, for example 3.50.';
            if (!/\d/.test(values.price)) return 'The price needs at least one number.';
            if (values.price.length > 40) return 'That price is too long (40 characters max).';
            if (values.offer.length > 60) return 'The offer text is too long (60 characters max).';
            if (values.comments.length > 200) return 'The note is too long (200 characters max).';
            if (values.tags.length > 400) return 'There are too many varieties saved for one product.';
            return '';
        },

        async saveProduct() {
            if (this.busy) return;

            const values = this.readForm();
            const problem = this.validate(values);
            if (problem) {
                window.alert(problem);
                return;
            }

            const duplicate = this.data.some(product =>
                String(product.category) === values.category &&
                String(product.name || '').trim().toLowerCase() === values.name.toLowerCase() &&
                String(product.id) !== String(this.editingId));

            if (duplicate && !window.confirm('"' + values.name + '" already exists in ' + values.category +
                '. Add it again anyway?')) {
                return;
            }

            this.setBusy(true);
            try {
                if (this.editingId === null) {
                    await adminPost({ action: 'create', product: values });
                } else {
                    await adminPost({ action: 'update', id: this.editingId, product: values });
                }

                this.closeModal();
                await this.load();
                this.showToast('Saved');
            } catch (error) {
                window.alert(error.message || 'The change could not be saved.');
            } finally {
                this.setBusy(false);
            }
        },

        async deleteProduct() {
            if (this.busy || !this.editingId) return;

            const product = this.findProduct(this.editingId);
            const name = product ? product.name : 'this product';
            if (!window.confirm('Delete "' + name + '"? This cannot be undone.')) return;

            this.setBusy(true);
            try {
                await adminPost({ action: 'delete', id: this.editingId });
                this.closeModal();
                await this.load();
                this.showToast('Deleted');
            } catch (error) {
                window.alert(error.message || 'The product could not be deleted.');
            } finally {
                this.setBusy(false);
            }
        },

        /* Disable the buttons while a request is in flight so a double tap
         * cannot create the same product twice. */
        setBusy(busy) {
            this.busy = busy;
            ['save-btn', 'delete-btn', 'cancel-btn'].forEach(id => {
                const button = document.getElementById(id);
                if (button) button.disabled = busy;
            });

            const save = document.getElementById('save-btn');
            if (save) save.textContent = busy ? 'Saving...' : 'Save Product';
        },


        /* --------------------------- new category --------------------------- */

        openCategoryModal() {
            const modal = document.getElementById('cat-modal');
            const field = document.getElementById('cat-name');
            const error = document.getElementById('cat-error');
            if (!modal || !field) return;

            field.value = '';
            if (error) error.hidden = true;
            modal.classList.add('open');
            setTimeout(() => field.focus(), 60);
        },

        closeCategoryModal() {
            const modal = document.getElementById('cat-modal');
            if (modal) modal.classList.remove('open');
        },

        /* Categories are not a separate table - they come from the products - so
         * "creating" one just opens the product form with that name filled in. */
        confirmCategory() {
            const field = document.getElementById('cat-name');
            const error = document.getElementById('cat-error');
            const raw = field ? field.value : '';
            const name = raw.replace(/\s+/g, ' ').trim();

            if (!name) {
                if (error) { error.textContent = 'Please type a category name.'; error.hidden = false; }
                return;
            }
            if (name.length > 60) {
                if (error) { error.textContent = 'That name is too long (60 characters max).'; error.hidden = false; }
                return;
            }

            const existing = this.categories.find(category =>
                category.toLowerCase() === name.toLowerCase());

            this.closeCategoryModal();
            this.pendingCategory = existing || name;
            this.openModal(null);
        },

        /* -------------------------------- misc ------------------------------ */

        showToast(message) {
            const toast = document.getElementById('toast');
            if (!toast) return;

            toast.textContent = message;
            toast.classList.add('visible');

            if (this.toastTimer) clearTimeout(this.toastTimer);
            this.toastTimer = setTimeout(() => toast.classList.remove('visible'), 2000);
        },

        logout() {
            sessionStorage.removeItem(PIN_KEY);
            window.location.replace('index.html');
        },

        backToShop() {
            window.location.href = 'index.html';
        },


        /* ------------------------------- events ----------------------------- */

        bindEvents() {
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
                        case 'new-product':
                            this.openModal(null);
                            break;
                        case 'new-category':
                            this.openCategoryModal();
                            break;
                        case 'all':
                            this.renderAll();
                            break;
                        case 'category':
                            this.renderCategory(button.dataset.cat);
                            break;
                        default:
                            break;
                    }
                });
            }

            const content = document.getElementById('main-content');
            if (content) {
                content.addEventListener('click', event => {
                    const card = event.target.closest('.product-card[data-id]');
                    if (card) this.openModal(card.dataset.id);
                });
            }

            /* Edit dialog */
            const cancel = document.getElementById('cancel-btn');
            if (cancel) cancel.addEventListener('click', () => this.closeModal());

            const save = document.getElementById('save-btn');
            if (save) save.addEventListener('click', () => this.saveProduct());

            const remove = document.getElementById('delete-btn');
            if (remove) remove.addEventListener('click', () => this.deleteProduct());

            const addTag = document.getElementById('add-tag-btn');
            if (addTag) {
                addTag.addEventListener('click', () => {
                    const field = this.addTagField('');
                    if (field) field.focus();
                });
            }

            /* Pressing Enter in a variety adds the next row instead of saving. */
            const tagContainer = document.getElementById('tags-container');
            if (tagContainer) {
                tagContainer.addEventListener('keydown', event => {
                    if (event.key === 'Enter' && event.target.classList.contains('edit-tag-item')) {
                        event.preventDefault();
                        const field = this.addTagField('');
                        if (field) field.focus();
                    }
                });
            }


            /* New category dialog */
            const catCancel = document.getElementById('cat-cancel');
            if (catCancel) catCancel.addEventListener('click', () => this.closeCategoryModal());

            const catConfirm = document.getElementById('cat-confirm');
            if (catConfirm) catConfirm.addEventListener('click', () => this.confirmCategory());

            const catName = document.getElementById('cat-name');
            if (catName) {
                catName.addEventListener('keydown', event => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        this.confirmCategory();
                    }
                });
            }

            /* Sidebar footer */
            const logout = document.getElementById('logout-btn');
            if (logout) logout.addEventListener('click', () => this.logout());

            const back = document.getElementById('back-btn');
            if (back) back.addEventListener('click', () => this.backToShop());

            /* Escape closes whichever dialog is open. */
            document.addEventListener('keydown', event => {
                if (event.key !== 'Escape') return;
                this.closeModal();
                this.closeCategoryModal();
            });
        }
    };

    window.app = app;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => app.init());
    } else {
        app.init();
    }
})();

