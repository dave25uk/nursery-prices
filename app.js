/* Shop / price-lookup page.
 * Requires config.js, shared.js and vendor/supabase.js (all loaded with defer). */
(function () {
    'use strict';

    const { escapeHtml, categoryClass, stockClass, firstLetter, debounce, formatUpdated,
        fetchWithTimeout } = window.Nursery;
    const cfg = window.NURSERY_CONFIG || {};
    const AZ_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    const CACHE_KEY = 'nursery_data';

    let supabaseClient = null;
    try {
        if (!window.supabase) throw new Error('supabase-js failed to load');
        supabaseClient = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey);
    } catch (error) {
        // Rendering the cached list must still work, so this is not fatal.
        console.error('Supabase could not start:', error);
    }


    const app = {
        data: [],
        categories: [],
        currentView: 'home',
        lastQuery: '',
        lastUpdated: '',
        searchSoon: null,

        /* ----------------------------- start-up ----------------------------- */

        init() {
            this.searchSoon = debounce(this.handleSearch.bind(this), 220);
            this.bindEvents();
            this.loadCache();

            if (this.data.length) {
                this.processCategories();
                this.renderSidebar();
                this.renderHome();
            }

            this.updateNetBanner();
            this.loadFromNetwork();
        },

        /* Show whatever was saved last time before the network answers. */
        loadCache() {
            try {
                const raw = localStorage.getItem(CACHE_KEY);
                if (!raw) return;
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    this.data = parsed;
                    this.lastUpdated = formatUpdated(parsed);
                }
            } catch (error) {
                console.warn('Saved prices could not be read', error);
            }
        },

        async loadFromNetwork() {
            if (!supabaseClient) {
                this.showProblem('The price list could not be loaded',
                    'The data connection is unavailable. Reopen the app once you are back online.');
                return;
            }

            try {
                const { data, error } = await supabaseClient.from('products').select('*');
                if (error) throw error;

                const rows = Array.isArray(data) ? data : [];
                this.data = rows;
                this.lastUpdated = formatUpdated(rows);

                try {
                    localStorage.setItem(CACHE_KEY, JSON.stringify(rows));
                } catch (error) {
                    console.warn('Prices could not be saved for offline use', error);
                }

                this.processCategories();
                this.refresh();
            } catch (error) {
                console.error('Database error', error);
                this.showProblem('The price list could not be loaded',
                    'Showing nothing yet - please check the connection and reopen the app.');
                this.updateNetBanner();
            }
        },

        /* Re-draw whatever is on screen after fresh data arrives. */
        refresh() {
            this.renderSidebar();
            if (this.currentView === 'search') {
                this.handleSearch();
            } else if (this.currentView === 'home' || this.categories.indexOf(this.currentView) === -1) {
                this.renderHome();
            } else {
                this.renderCategory(this.currentView);
            }
        },

        processCategories() {
            const seen = new Set();
            this.data.forEach(product => {
                if (product && product.category) seen.add(product.category);
            });
            this.categories = Array.from(seen).sort((a, b) => a.localeCompare(b));
        },

        /* ----------------------------- rendering ---------------------------- */

        renderSidebar() {
            const nav = document.getElementById('sidebar-nav');
            if (!nav) return;

            const scroller = nav.closest('.sidebar');
            const scrollTop = scroller ? scroller.scrollTop : 0;

            const homeActive = this.currentView === 'home' ? 'active' : '';
            let html = '<button type="button" class="nav-btn home-btn ' + homeActive +
                '" data-action="home">HOME</button>';

            this.categories.forEach(category => {
                const active = this.currentView === category ? 'active' : '';
                html += '<button type="button" class="nav-btn ' + categoryClass(category) + ' ' + active +
                    '" data-action="category" data-cat="' + escapeHtml(category) + '">' +
                    escapeHtml(String(category).toUpperCase()) + '</button>';
            });

            nav.innerHTML = html;
            if (scroller) scroller.scrollTop = scrollTop;
            this.revealActiveNav();
        },

        /* In the compact layout the categories are a horizontal strip, so the
         * active button can end up off screen after a tap. Scroll it back in,
         * keeping clear of the pinned management button on the right. */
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

        renderHome() {
            this.currentView = 'home';
            this.clearSearchBox();
            this.showAzRail(false);

            const container = document.getElementById('main-content');
            if (!container) return;

            const updated = this.lastUpdated
                ? '<p class="home-updated">Last updated: ' + escapeHtml(this.lastUpdated) + '</p>'
                : '';

            container.innerHTML =
                '<div class="home-view">' +
                '<img src="logo.png" alt="The Old Forge Nursery" width="450" height="229">' +
                '<h2 class="home-title">Price List</h2>' +
                updated +
                '</div>';

            container.scrollTop = 0;
            this.renderSidebar();
        },

        renderCategory(category) {
            this.currentView = category;
            this.clearSearchBox();

            const products = this.data
                .filter(product => product.category === category)
                .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

            this.renderList(products, 'Nothing in this category yet',
                'Add products from the Management page.');
            this.renderAZ(products);
            this.showAzRail(true);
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
            } else {
                container.innerHTML = '<div class="product-list">' +
                    products.map(product => this.card(product)).join('') +
                    '</div>';
            }

            container.scrollTop = 0;
        },

        card(product) {
            const name = product.name || '';
            const letter = firstLetter(name);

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

            return '<div class="product-card ' + stockClass(product.stock) + ' ' +
                categoryClass(product.category) + '" data-letter="' + escapeHtml(letter) + '">' +
                '<div class="prod-main">' +
                '<div class="prod-row">' +
                '<div class="prod-name">' + escapeHtml(name) + tag + '</div>' +
                '<div class="prod-meta">' + offer +
                '<div class="prod-price">' + escapeHtml(product.price || '') + '</div>' +
                '</div>' +
                '</div>' +
                ((stock || comment) ? '<div class="status-line">' + stock + comment + '</div>' : '') +
                '</div>' +
                '</div>';
        },

        /* ------------------------------ searching --------------------------- */

        /* Every word has to appear somewhere in the row, so "shade perennial"
         * narrows down instead of widening. Tags, offers and comments are all
         * searchable - staff often remember a note rather than the name. */
        search(query) {
            const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
            if (!terms.length) return [];

            const whole = query.toLowerCase();

            return this.data.map(product => {
                const name = String(product.name || '');
                const tags = String(product.tags || '');
                const haystack = [name, tags, product.category, product.offer, product.comments]
                    .map(value => String(value || ''))
                    .join(' \n ')
                    .toLowerCase();

                if (!terms.every(term => haystack.indexOf(term) !== -1)) return null;

                let matchedTag = null;
                if (name.toLowerCase().indexOf(whole) === -1) {
                    matchedTag = tags.split(',')
                        .map(tag => tag.trim())
                        .filter(Boolean)
                        .find(tag => terms.every(term => tag.toLowerCase().indexOf(term) !== -1)) || null;
                }

                return Object.assign({}, product, { matchedTag: matchedTag });
            })
                .filter(Boolean)
                .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
        },

        handleSearch() {
            const input = document.getElementById('main-search');
            const query = input ? input.value.trim() : '';
            this.lastQuery = query;
            this.toggleClearButton(query);

            if (!query) {
                this.renderHome();
                return;
            }

            this.currentView = 'search';
            const results = this.search(query);

            this.renderList(results,
                'No matches for "' + query + '"',
                'Try a plant name, a variety, or a keyword such as "shade" or "hanging".');
            this.renderAZ(results);
            this.showAzRail(true);
            this.renderSidebar();
        },

        toggleClearButton(query) {
            const clear = document.getElementById('search-clear');
            if (clear) clear.classList.toggle('visible', !!query);
        },

        clearSearchBox() {
            const input = document.getElementById('main-search');
            if (input) input.value = '';
            this.lastQuery = '';
            this.toggleClearButton('');
        },

        clearSearch() {
            this.clearSearchBox();
            this.renderHome();
            const input = document.getElementById('main-search');
            if (input) input.blur();
        },

        /* ------------------------------- A-Z rail --------------------------- */

        renderAZ(products) {
            const rail = document.getElementById('az-rail');
            if (!rail) return;

            const list = Array.isArray(products) ? products : this.data;
            const available = new Set();
            list.forEach(product => {
                if (product && product.name) available.add(firstLetter(product.name));
            });

            const letters = available.has('#') ? ['#'].concat(AZ_LETTERS) : AZ_LETTERS;

            rail.innerHTML = letters.map(letter => {
                if (available.has(letter)) {
                    return '<div class="az-letter available" data-letter="' + letter +
                        '" role="button" aria-label="Jump to ' + letter + '">' + letter + '</div>';
                }
                return '<div class="az-letter">' + letter + '</div>';
            }).join('');

            this.positionAzRail();
        },

        showAzRail(visible) {
            const rail = document.getElementById('az-rail');
            if (!rail) return;
            rail.classList.toggle('visible', !!visible);
            if (visible) this.positionAzRail();
        },

        /* The header height is no longer hard-coded, so the rail is positioned
         * from the header that is actually on screen. In the compact layout the
         * category strip sits underneath the header, so the rail has to clear
         * both. */
        positionAzRail() {
            const rail = document.getElementById('az-rail');
            const header = document.querySelector('.header');
            if (!rail) return;

            let top = header ? header.getBoundingClientRect().bottom : 0;

            const sidebar = document.querySelector('.sidebar');
            if (sidebar) {
                const box = sidebar.getBoundingClientRect();
                // Only the top strip counts; the tall wide-screen column is ignored.
                if (box.height > 0 && box.bottom > top && box.bottom < window.innerHeight / 2) {
                    top = box.bottom;
                }
            }

            rail.style.top = Math.round(top) + 'px';
        },

        scrollToLetter(letter) {
            const cards = document.querySelectorAll('.product-card[data-letter]');
            for (let i = 0; i < cards.length; i += 1) {
                if (cards[i].getAttribute('data-letter') === letter) {
                    cards[i].scrollIntoView({ block: 'start', behavior: 'smooth' });
                    return;
                }
            }
        },

        /* ------------------------------ management -------------------------- */

        openManagement() {
            const modal = document.getElementById('pin-modal');
            const field = document.getElementById('pin-field');
            this.hidePinError();
            if (field) field.value = '';
            if (modal) modal.classList.add('open');
            if (field) setTimeout(() => field.focus(), 60);
        },

        closeManagement() {
            const modal = document.getElementById('pin-modal');
            if (modal) modal.classList.remove('open');
        },

        showPinError(message) {
            const error = document.getElementById('pin-error');
            if (!error) return;
            error.textContent = message;
            error.hidden = false;
        },

        hidePinError() {
            const error = document.getElementById('pin-error');
            if (!error) return;
            error.hidden = true;
            error.textContent = '';
        },

        async verifyPin() {
            const field = document.getElementById('pin-field');
            const button = document.getElementById('pin-login');
            const pin = field ? field.value.trim() : '';

            if (!pin) {
                this.showPinError('Please enter the PIN.');
                return;
            }

            this.hidePinError();
            if (button) {
                button.disabled = true;
                button.textContent = 'Checking...';
            }

            try {
                const response = await fetchWithTimeout('/api/products', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'x-admin-pin': pin
                    },
                    body: JSON.stringify({ action: 'verify' })
                });

                if (response.ok) {
                    sessionStorage.setItem('adminPin', pin);
                    window.location.href = 'management.html';
                    return;
                }

                this.showPinError(response.status === 429
                    ? 'Too many attempts. Please wait a few minutes.'
                    : 'Incorrect PIN. Please try again.');

                if (field) {
                    field.value = '';
                    field.focus();
                }
            } catch (error) {
                console.error('PIN check failed', error);
                this.showPinError('Could not reach the server. Check the connection.');
            } finally {
                if (button) {
                    button.disabled = false;
                    button.textContent = 'Login';
                }
            }
        },

        /* --------------------------- offline / errors ----------------------- */

        updateNetBanner() {
            const banner = document.getElementById('net-banner');
            if (!banner) return;

            if (navigator.onLine === false) {
                banner.textContent = 'Offline - showing saved prices';
                banner.hidden = false;
            } else {
                banner.hidden = true;
            }
        },

        showProblem(title, message) {
            if (this.data.length) return;   // cached prices beat an error notice
            const container = document.getElementById('main-content');
            if (!container) return;

            container.innerHTML = '<div class="empty-state">' +
                '<span class="empty-icon">⚠️</span>' +
                escapeHtml(title) +
                '<small>' + escapeHtml(message) + '</small>' +
                '</div>';
            this.showAzRail(false);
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

            const mgmt = document.getElementById('mgmt-btn');
            if (mgmt) mgmt.addEventListener('click', () => this.openManagement());

            const nav = document.getElementById('sidebar-nav');
            if (nav) {
                nav.addEventListener('click', event => {
                    const button = event.target.closest('button[data-action]');
                    if (!button) return;
                    if (button.dataset.action === 'home') {
                        this.renderHome();
                    } else if (button.dataset.action === 'category') {
                        this.renderCategory(button.dataset.cat);
                    }
                });
            }

            const rail = document.getElementById('az-rail');
            if (rail) {
                rail.addEventListener('click', event => {
                    const letter = event.target.closest('.az-letter[data-letter]');
                    if (letter) this.scrollToLetter(letter.dataset.letter);
                });
            }

            const pinField = document.getElementById('pin-field');
            if (pinField) {
                pinField.addEventListener('input', () => this.hidePinError());
                pinField.addEventListener('keydown', event => {
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        this.verifyPin();
                    }
                });
            }

            const pinCancel = document.getElementById('pin-cancel');
            if (pinCancel) pinCancel.addEventListener('click', () => this.closeManagement());

            const pinLogin = document.getElementById('pin-login');
            if (pinLogin) pinLogin.addEventListener('click', () => this.verifyPin());

            window.addEventListener('online', () => {
                this.updateNetBanner();
                this.loadFromNetwork();
            });
            window.addEventListener('offline', () => this.updateNetBanner());
            window.addEventListener('resize', () => this.positionAzRail());
            window.addEventListener('orientationchange', () => setTimeout(() => this.positionAzRail(), 250));
        }
    };

    window.app = app;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => app.init());
    } else {
        app.init();
    }
})();




