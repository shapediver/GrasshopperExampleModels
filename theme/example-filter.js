// Client-side filtering for tables generated from `[filtered-table]: #` markers.
// The filter bar (.example-filter) is followed by the table; each row's ref cell carries a
// data-category attribute. The active filter is taken from the URL hash, e.g. `#components`.
(function () {
    'use strict';

    function findTable(bar) {
        for (let el = bar.nextElementSibling; el; el = el.nextElementSibling) {
            if (el.tagName === 'TABLE') return el;
            const table = el.querySelector('table');
            if (table) return table;
        }
        return null;
    }

    function currentHash() {
        try {
            return decodeURIComponent(window.location.hash.slice(1));
        } catch (e) {
            return '';
        }
    }

    function setup(bar) {
        const table = findTable(bar);
        if (!table || !table.tBodies[0]) return;

        const links = Array.from(bar.querySelectorAll('a[data-filter]'));
        const filters = links.map((a) => a.dataset.filter);
        const rows = Array.from(table.tBodies[0].rows);

        function apply() {
            const hash = currentHash();
            const active = filters.includes(hash) ? hash : 'all';

            for (const row of rows) {
                const tag = row.querySelector('[data-category]');
                const category = tag ? tag.dataset.category : null;
                row.hidden = active !== 'all' && category !== active;
            }
            for (const a of links) {
                const on = a.dataset.filter === active;
                a.classList.toggle('active', on);
                a.setAttribute('aria-pressed', on ? 'true' : 'false');
            }
        }

        // Change the hash without the browser jumping to a matching element id.
        bar.addEventListener('click', (event) => {
            const a = event.target.closest('a[data-filter]');
            if (!a) return;
            event.preventDefault();
            history.pushState(null, '', a.getAttribute('href'));
            apply();
        });
        window.addEventListener('hashchange', apply);
        window.addEventListener('popstate', apply);
        apply();
    }

    function init() {
        document.querySelectorAll('.example-filter').forEach(setup);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
