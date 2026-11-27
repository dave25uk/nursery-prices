/* Small helpers shared by the shop page (app.js) and the management page (admin.js).
 * Loaded before both with defer and exposed as window.Nursery.
 *
 * Everything that both pages need lives here exactly once - the sidebar, the
 * cards, the search and the dialogs used to be written out twice, so a fix on
 * one page quietly missed the other. */
window.Nursery = (function () {
    'use strict';

    /* ------------------------------- escaping ------------------------------- */

    /* Escape anything that is going to be put into HTML (product names, tags,
     * comments and so on are typed by people and must never be treated as markup). */
    function escapeHtml(value) {
        return String(value === null || value === undefined ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    /* ------------------------------- categories ----------------------------- */

    /* 'Basket Plants' -> 'basket-plants'. Used for the colour-coding classes and
     * for the deterministic colour fallback below. */
    function slugify(value) {
        return String(value === null || value === undefined ? '' : value)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
    }

    function categoryClass(category) {
        const slug = slugify(category);
        return slug ? 'cat-' + slug : 'cat-none';
    }

    /* The colours the shop already knows, hand-picked so the familiar
     * categories keep their identity. Every category that is NOT listed here
     * used to come out the same green, which made a newly added category look
     * exactly like the last one. */
    const CATEGORY_COLOURS = {
        'basket-plants': '#c2185b',       // rich pink
        'bedding': '#e64a19',             // burnt orange
        'bedding-plants': '#e64a19',
        'compost': '#6d4c41',             // earth brown
        'melcourt-stone-etc': '#546e7a',  // blue grey
        'perennials': '#6a1b9a',          // deep purple
        'shrubs': '#2e7d32',              // nursery green
        'shrubs-and-trees': '#2e7d32',
        'trees': '#00796b',               // teal
        'vegetables': '#7cb342'           // bright leaf green
    };

    /* Everything a category added later can be given, most distinct hues
     * first. Fourteen is far more than the shop is ever likely to need. */
    const PALETTE = [
        '#c2185b', '#e64a19', '#f9a825', '#827717', '#558b2f',
        '#00796b', '#0277bd', '#3949ab', '#6a1b9a', '#8e24aa',
        '#546e7a', '#6d4c41', '#00838f', '#ad1457'
    ];

    function hashString(value) {
        let hash = 0;
        const text = String(value || '');
        for (let i = 0; i < text.length; i += 1) {
            hash = ((hash * 31) + text.charCodeAt(i)) | 0;
        }
        return Math.abs(hash);
    }

    /* slug -> colour for the categories that are really in the list, filled in
     * by setCategories() once the products have loaded. */
    let assignedColours = {};

    /* The free palette entries are handed out in alphabetical order, so no two
     * new categories share a colour and the choice is the same on every reload
     * and on both pages. A known category keeps its hand-picked colour and
     * removes it from the free list, so a new one never copies a neighbour. */
    function setCategories(categories) {
        const names = (categories || [])
            .map(function (name) { return String(name === null || name === undefined ? '' : name); })
            .filter(function (name) { return slugify(name); })
            .sort(function (a, b) { return a.localeCompare(b); });

        const map = {};
        const used = new Set();

        names.forEach(function (name) {
            const slug = slugify(name);
            if (map[slug] || !CATEGORY_COLOURS[slug]) return;
            map[slug] = CATEGORY_COLOURS[slug];
            used.add(CATEGORY_COLOURS[slug]);
        });

        const free = PALETTE.filter(function (colour) { return !used.has(colour); });
        let taken = 0;

        names.forEach(function (name) {
            const slug = slugify(name);
            if (map[slug]) return;
            /* Once every free colour is in use the palette starts again, still
             * picked from the name so it does not change between loads. */
            const colour = taken < free.length
                ? free[taken]
                : PALETTE[hashString(slug) % PALETTE.length];
            taken += 1;
            map[slug] = colour;
        });

        assignedColours = map;
        return map;
    }

    function categoryColor(category) {
        const slug = slugify(category);
        if (!slug) return '#c7c7c7';
        return CATEGORY_COLOURS[slug] ||
            assignedColours[slug] ||
            PALETTE[hashString(slug) % PALETTE.length];
    }

    /* White on a pale colour (gold, leaf green) is nearly invisible, so the
     * active button takes whichever of white or near-black reads better. The
     * two are equally readable at a relative luminance of about 0.18. */
    function categoryInk(category) {
        const hex = String(categoryColor(category)).replace('#', '');

        function channel(index) {
            const value = parseInt(hex.slice(index, index + 2), 16) / 255;
            return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
        }

        const luminance = (0.2126 * channel(0)) + (0.7152 * channel(2)) + (0.0722 * channel(4));
        return luminance > 0.18 ? '#141414' : '#fff';
    }

    /* Empty / 'In Stock' -> no tint, 'Low Stock' -> amber, 'Out of Stock' -> red. */
    function stockClass(stock) {
        const value = String(stock || '').toLowerCase();
        if (value.indexOf('out') !== -1) return 'card-out';
        if (value.indexOf('low') !== -1) return 'card-low';
        return '';
    }

    /* First A-Z character of a name, or '#' for names that start with a digit
     * or symbol so that they are still reachable from the A-Z rail. */
    function firstLetter(name) {
        const first = String(name || '').trim().charAt(0).toUpperCase();
        return /[A-Z]/.test(first) ? first : '#';
    }

    function debounce(fn, wait) {
        let timer = null;
        return function () {
            const context = this;
            const args = arguments;
            if (timer) clearTimeout(timer);
            timer = setTimeout(function () {
                timer = null;
                fn.apply(context, args);
            }, wait);
        };
    }

    /* The newest updated_at in the list, formatted for display. */
    function formatUpdated(products) {
        const times = (products || [])
            .map(function (p) { return p && p.updated_at; })
            .filter(Boolean)
            .map(function (value) { return new Date(value).getTime(); })
            .filter(function (time) { return !isNaN(time); });

        if (!times.length) return '';

        const latest = new Date(Math.max.apply(null, times));
        return latest.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
    }

    /* 'Petunia, Geranium' -> ['Petunia', 'Geranium'] */
    function parseTags(tags) {
        return String(tags || '')
            .split(',')
            .map(function (tag) { return tag.trim(); })
            .filter(Boolean);
    }

    /* fetch() with a timeout, so a dead connection (or a tablet that has just
     * dropped off the Wi-Fi) cannot leave a button spinning forever. */
    async function fetchWithTimeout(url, options, timeoutMs) {
        const controller = new AbortController();
        const timer = setTimeout(function () { controller.abort(); }, timeoutMs || 15000);
        const merged = Object.assign({}, options || {}, { signal: controller.signal });

        try {
            return await fetch(url, merged);
        } finally {
            clearTimeout(timer);
        }
    }

    /* -------------------------------- searching ----------------------------- */

    /* Scoring, so the best match is at the top instead of everything being
     * alphabetical: a name beats a variety, which beats a note. Every word still
     * has to match somewhere, so "shade perennial" narrows down. */
    const SCORE = {
        NAME_PREFIX: 100,     // "pet"    -> "Petunia"
        NAME_WORD: 70,        // "pet"    -> "Trailing Petunia"
        NAME_CONTAINS: 45,    // "tuni"   -> "Petunia"
        TAG_PREFIX: 35,       // "surf"   -> variety "Surfinia"
        TAG_CONTAINS: 25,
        FIELD: 15,            // offer / category / staff note
        TYPO_NAME: 20,        // "petuna" -> "Petunia"
        TYPO_TAG: 12
    };

    const TYPO_MIN_LENGTH = 5;

    function normalize(value) {
        return String(value === null || value === undefined ? '' : value).toLowerCase();
    }

    function words(value) {
        return normalize(value).split(/[^a-z0-9]+/).filter(Boolean);
    }

    /* True when a and b are the same word with at most one letter added,
     * removed or swapped. Deliberately strict: fuzzy matching that is too keen
     * is worse than no fuzzy matching. */
    function withinOneEdit(a, b) {
        if (a === b) return true;

        const long = a.length >= b.length ? a : b;
        const short = a.length >= b.length ? b : a;
        if (long.length - short.length > 1) return false;

        let i = 0;
        while (i < short.length && long.charAt(i) === short.charAt(i)) i += 1;

        if (long.length === short.length) {
            return long.slice(i + 1) === short.slice(i + 1);
        }
        return long.slice(i + 1) === short.slice(i);
    }

    /* How well one search word matches one product, or null for no match. */
    function scoreTerm(term, product) {
        const name = normalize(product.name);

        if (name.indexOf(term) === 0) return { score: SCORE.NAME_PREFIX, tag: null };
        if (words(name).some(function (word) { return word.indexOf(term) === 0; })) {
            return { score: SCORE.NAME_WORD, tag: null };
        }
        if (name.indexOf(term) !== -1) return { score: SCORE.NAME_CONTAINS, tag: null };

        const tags = parseTags(product.tags);
        let bestTag = null;
        let bestTagScore = 0;

        tags.forEach(function (tag) {
            const lower = normalize(tag);
            let score = 0;
            if (lower.indexOf(term) === 0 ||
                words(lower).some(function (word) { return word.indexOf(term) === 0; })) {
                score = SCORE.TAG_PREFIX;
            } else if (lower.indexOf(term) !== -1) {
                score = SCORE.TAG_CONTAINS;
            }
            if (score > bestTagScore) {
                bestTagScore = score;
                bestTag = tag;
            }
        });

        if (bestTagScore) return { score: bestTagScore, tag: bestTag };

        const fields = [product.category, product.offer, product.comments];
        if (fields.some(function (field) { return normalize(field).indexOf(term) !== -1; })) {
            return { score: SCORE.FIELD, tag: null };
        }

        /* A single typo, but only in a word long enough for a typo to be
         * plausible - otherwise "zzz" starts matching everything. */
        if (term.length >= TYPO_MIN_LENGTH) {
            const nameTypo = words(name).some(function (word) {
                return word.length >= TYPO_MIN_LENGTH && withinOneEdit(term, word);
            });
            if (nameTypo) return { score: SCORE.TYPO_NAME, tag: null };

            const tagTypo = tags.find(function (tag) {
                return words(tag).some(function (word) {
                    return word.length >= TYPO_MIN_LENGTH && withinOneEdit(term, word);
                });
            });
            if (tagTypo) return { score: SCORE.TYPO_TAG, tag: tagTypo };
        }

        return null;
    }

    /* Returns matches, best first, each with `matchedTag` (the variety that
     * caused the match, for the badge) and `searchScore`. */
    function searchProducts(products, query) {
        const raw = String(query === null || query === undefined ? '' : query).trim();
        if (!raw) return [];

        const terms = normalize(raw).split(/\s+/).filter(Boolean);
        const whole = normalize(raw);

        return (products || [])
            .map(function (product) {
                let score = 0;
                let matchedTag = null;

                for (let i = 0; i < terms.length; i += 1) {
                    const result = scoreTerm(terms[i], product);
                    if (!result) return null;
                    score += result.score;
                    if (!matchedTag && result.tag) matchedTag = result.tag;
                }

                const nameHasWholeQuery = normalize(product.name).indexOf(whole) !== -1;
                return Object.assign({}, product, {
                    matchedTag: nameHasWholeQuery ? null : matchedTag,
                    searchScore: score
                });
            })
            .filter(Boolean)
            .sort(function (a, b) {
                if (b.searchScore !== a.searchScore) return b.searchScore - a.searchScore;
                return String(a.name || '').localeCompare(String(b.name || ''));
            });
    }

    /* -------------------------------- sidebar ------------------------------- */

    /* One builder for every sidebar button on both pages, so the active state,
     * the colour and the screen-reader hint can never drift apart. */
    function sidebarButton(label, options) {
        const opts = options || {};
        const classes = ['nav-btn'];
        if (opts.extra) classes.push(opts.extra);
        if (opts.category) classes.push(categoryClass(opts.category));
        if (opts.active) classes.push('active');

        let attributes = ' data-action="' + escapeHtml(opts.action) + '"';
        if (opts.category) {
            attributes += ' data-cat="' + escapeHtml(opts.category) + '"';
            attributes += ' style="--cat:' + categoryColor(opts.category) +
                ';--cat-ink:' + categoryInk(opts.category) + '"';
        }
        if (opts.active) attributes += ' aria-current="true"';

        return '<button type="button" class="' + classes.join(' ') + '"' + attributes + '>' +
            escapeHtml(label) + '</button>';
    }

    /* ------------------------------ phone drawer ---------------------------- */

    /* On a phone in portrait the categories are a drawer instead of a column:
     * 280px of a 375px screen is most of the screen. The button that opens it
     * is hidden by CSS on anything wider, and the drawer rules only exist
     * inside the phone media query - so a tablet still gets the plain sidebar
     * and this simply never has anything to do there. */
    function initNav() {
        const toggle = document.getElementById('nav-toggle');
        const sidebar = document.getElementById('sidebar');
        if (!toggle || !sidebar) return null;

        const backdrop = document.getElementById('nav-backdrop');
        const closeBtn = document.getElementById('nav-close');

        function setOpen(open, focus) {
            sidebar.classList.toggle('open', open);
            toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
            if (backdrop) backdrop.hidden = !open;
            if (!focus) return;

            const target = focus === 'toggle' ? toggle : sidebar.querySelector('.nav-btn');
            if (target && typeof target.focus === 'function') target.focus();
        }

        function open() { setOpen(true, 'first'); }
        function close() { setOpen(false, null); }

        toggle.addEventListener('click', function () {
            if (sidebar.classList.contains('open')) {
                close();
                toggle.focus();
            } else {
                open();
            }
        });

        if (closeBtn) closeBtn.addEventListener('click', function () { close(); toggle.focus(); });
        if (backdrop) backdrop.addEventListener('click', function () { close(); toggle.focus(); });

        /* Tapping a category, Management or Log Out shuts the drawer, so the
         * list that was asked for is not left underneath it. The page's own
         * handler has already run by the time this bubbles up here. */
        sidebar.addEventListener('click', function (event) {
            if (!event.target.closest('button[data-action]')) return;
            if (sidebar.classList.contains('open')) close();
        });

        document.addEventListener('keydown', function (event) {
            if (event.key !== 'Escape' || !sidebar.classList.contains('open')) return;
            close();
            toggle.focus();
        });

        /* Turning the phone to landscape brings the ordinary layout back, so
         * drop the drawer state rather than leave it open for the next turn. */
        if (typeof window.matchMedia === 'function') {
            const narrow = window.matchMedia('(max-width: 600px)');
            const onChange = function () { if (!narrow.matches) close(); };
            if (typeof narrow.addEventListener === 'function') narrow.addEventListener('change', onChange);
            else if (typeof narrow.addListener === 'function') narrow.addListener(onChange);
        }

        return {
            open: open,
            close: close,
            isOpen: function () { return sidebar.classList.contains('open'); }
        };
    }

    /* The drawer button doubles as the "where am I" label: on a phone the
     * sidebar, and the highlighted button in it, are out of sight most of the
     * time. */
    function navLabelFor(view) {
        if (!view || view === 'home') return 'Categories';
        if (view === 'all') return 'All stock';
        if (view === 'search') return 'Search results';
        return String(view);
    }

    function setNavLabel(view) {
        const label = document.getElementById('nav-toggle-text');
        if (label) label.textContent = navLabelFor(view);
    }

    /* --------------------------------- dialogs ------------------------------ */

    /* Modals are native <dialog> elements, which gives a real focus trap and
     * Escape-to-close for free. jsdom (used by the tests) does not implement
     * showModal() yet, so fall back to the open attribute there. */
    function openDialog(dialog) {
        if (!dialog) return null;
        /* The class is how the rest of the page (and the tests) know a dialog is
         * up: the styling itself comes from being a native open <dialog>. */
        dialog.classList.add('open');

        if (typeof dialog.showModal === 'function') {
            try {
                if (!dialog.open) dialog.showModal();
                return dialog;
            } catch (error) {
                /* Already open, or a browser that refuses - use the attribute. */
            }
        }

        dialog.setAttribute('open', '');
        return dialog;
    }

    function closeDialog(dialog) {
        if (!dialog) return null;
        dialog.classList.remove('open');

        if (typeof dialog.close === 'function') {
            try { dialog.close(); } catch (error) { /* was not open */ }
        }
        dialog.removeAttribute('open');
        return dialog;
    }

    /* Screen-reader announcement for something that changed without a page
     * load ("12 products found"). The region is cleared first because some
     * readers only speak a change, not a repeat of the same text. */
    function announce(message) {
        const region = document.getElementById('sr-status');
        if (!region) return;
        region.textContent = '';
        setTimeout(function () { region.textContent = message; }, 30);
    }

    return {
        escapeHtml: escapeHtml,
        slugify: slugify,
        categoryClass: categoryClass,
        categoryColor: categoryColor,
        categoryInk: categoryInk,
        setCategories: setCategories,
        stockClass: stockClass,
        firstLetter: firstLetter,
        debounce: debounce,
        formatUpdated: formatUpdated,
        parseTags: parseTags,
        fetchWithTimeout: fetchWithTimeout,
        searchProducts: searchProducts,
        sidebarButton: sidebarButton,
        initNav: initNav,
        navLabelFor: navLabelFor,
        setNavLabel: setNavLabel,
        openDialog: openDialog,
        closeDialog: closeDialog,
        announce: announce
    };
})();
