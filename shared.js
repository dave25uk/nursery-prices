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

    /* The shop's own palette. A category that is not listed here still gets a
     * colour - derived from its name - so a category added on the tablet on a
     * Saturday morning never comes out plain grey. */
    const CATEGORY_COLOURS = {
        'basket-plants': '#e91e63',
        'bedding': '#ff9800',
        'bedding-plants': '#ff9800',
        'compost': '#795548',
        'melcourt-stone-etc': '#607d8b',
        'perennials': '#9c27b0',
        'shrubs': '#2e7d32',
        'shrubs-and-trees': '#2e7d32',
        'trees': '#00695c',
        'vegetables': '#8bc34a'
    };

    const PALETTE = [
        '#e91e63', '#ff9800', '#795548', '#607d8b',
        '#9c27b0', '#2e7d32', '#8bc34a', '#00695c'
    ];

    function hashString(value) {
        let hash = 0;
        const text = String(value || '');
        for (let i = 0; i < text.length; i += 1) {
            hash = ((hash * 31) + text.charCodeAt(i)) | 0;
        }
        return Math.abs(hash);
    }

    function categoryColor(category) {
        const slug = slugify(category);
        if (!slug) return '#c7c7c7';
        return CATEGORY_COLOURS[slug] || PALETTE[hashString(slug) % PALETTE.length];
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
            attributes += ' style="--cat:' + categoryColor(opts.category) + '"';
        }
        if (opts.active) attributes += ' aria-current="true"';

        return '<button type="button" class="' + classes.join(' ') + '"' + attributes + '>' +
            escapeHtml(label) + '</button>';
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
        stockClass: stockClass,
        firstLetter: firstLetter,
        debounce: debounce,
        formatUpdated: formatUpdated,
        parseTags: parseTags,
        fetchWithTimeout: fetchWithTimeout,
        searchProducts: searchProducts,
        sidebarButton: sidebarButton,
        openDialog: openDialog,
        closeDialog: closeDialog,
        announce: announce
    };
})();
