/* Small helpers shared by the shop page (app.js) and the management page (admin.js). */
window.Nursery = (function () {
    'use strict';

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

    /* 'Basket Plants' -> 'cat-basket-plants' (used for the colour-coding classes). */
    function categoryClass(category) {
        const slug = String(category || '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
        return slug ? 'cat-' + slug : 'cat-none';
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

    return {
        escapeHtml: escapeHtml,
        categoryClass: categoryClass,
        stockClass: stockClass,
        firstLetter: firstLetter,
        debounce: debounce,
        formatUpdated: formatUpdated,
        parseTags: parseTags,
        fetchWithTimeout: fetchWithTimeout
    };
})();

