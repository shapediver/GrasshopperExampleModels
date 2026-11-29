import fs from 'fs';
import path from 'path';
import {
    createAppUrl,
    Examples,
    FILE_NAME_DEFINITIONS,
    FILE_NAME_EXAMPLES,
    FILTERED_TABLE_ANCHOR,
    MDBOOK_ANCHOR_REGEX,
    SCHEMA_EXAMPLES,
} from './utils';

(function () {
    const mdbookPath = process.argv[2];
    if (!fs.existsSync(mdbookPath)) {
        console.error(`Path to mdbook does not exist: ${mdbookPath}`);
        process.exit(1);
    }

    // Find all folders one level deep in mdbook directory that contain an example file
    const foldersWithExampleFile = fs
        .readdirSync(mdbookPath, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .filter((entry) => fs.existsSync(path.join(mdbookPath, entry.name, FILE_NAME_EXAMPLES)));

    if (foldersWithExampleFile.length === 0) {
        console.warn('No example files found in mdbook directory - nothing to do.');
        process.exit(0);
    }

    // Folders whose examples are shown on another chapter's page: folder name -> including folder
    const includedBy = new Map<string, string>();

    try {
        for (const folderWithExampleFile of foldersWithExampleFile) {
            const dir = path.join(mdbookPath, folderWithExampleFile.name),
                markdownFile = path.join(dir, FILE_NAME_DEFINITIONS);

            // A folder without its own page must be included by another page (checked below)
            if (!fs.existsSync(markdownFile)) continue;

            console.log('Processing folder:', dir);

            const examplesData = loadExamples(dir);
            const markdownData = fs.readFileSync(markdownFile, 'utf-8');
            const matches = [...markdownData.matchAll(MDBOOK_ANCHOR_REGEX)];

            // Single filterable table: one marker, anchors become filters
            if (matches.some((m) => m[1] === FILTERED_TABLE_ANCHOR)) {
                if (matches.length !== 1) {
                    throw new Error(`A file using [${FILTERED_TABLE_ANCHOR}]: # must contain
exactly one anchor line (found ${matches.length}).`);
                }

                // Optional list of sibling folders whose examples are merged into this table
                const includes = (matches[0][2] ?? '').split(/\s+/).filter(Boolean);
                const merged: Examples = { ...examplesData };
                for (const include of includes) {
                    const includeDir = path.join(mdbookPath, include);
                    if (!fs.existsSync(path.join(includeDir, FILE_NAME_EXAMPLES))) {
                        throw new Error(`Included folder '${include}' has no ${FILE_NAME_EXAMPLES}.`);
                    }
                    if (fs.existsSync(path.join(includeDir, FILE_NAME_DEFINITIONS))) {
                        throw new Error(`Included folder '${include}' must not have its own
${FILE_NAME_DEFINITIONS}, otherwise its examples would be listed twice.`);
                    }
                    if (includedBy.has(include)) {
                        throw new Error(`Folder '${include}' is included by both
'${includedBy.get(include)}' and '${folderWithExampleFile.name}'.`);
                    }
                    includedBy.set(include, folderWithExampleFile.name);
                    Object.assign(merged, rebaseExamples(loadExamples(includeDir), includeDir, dir));
                }

                const updatedMarkdown = markdownData.replace(MDBOOK_ANCHOR_REGEX, () =>
                    createFilteredTable(groupByAnchor(merged))
                );
                fs.writeFileSync(markdownFile, updatedMarkdown, 'utf-8');
                continue;
            }

            if (matches.some((m) => m[2] !== undefined)) {
                throw new Error(`Folder lists are only supported on [${FILTERED_TABLE_ANCHOR}]: #.`);
            }

            // Validate anchor count matches
            const tables = groupByAnchor(examplesData);
            const tableEntries = Object.entries(tables);
            if (matches.length !== tableEntries.length) {
                throw new Error(`Number of anchors in markdown file (${matches.length}) does not
match number of unique anchors in examples JSON (${tableEntries.length}).`);
            }

            // Replace each anchor line with its generated table
            const updatedMarkdown = markdownData.replace(MDBOOK_ANCHOR_REGEX, (_, anchor) =>
                createTable(tables[anchor] ?? [])
            );

            fs.writeFileSync(markdownFile, updatedMarkdown, 'utf-8');
        }

        // Every folder without a page must be shown on some other page
        for (const folder of foldersWithExampleFile) {
            const hasPage = fs.existsSync(path.join(mdbookPath, folder.name, FILE_NAME_DEFINITIONS));
            if (!hasPage && !includedBy.has(folder.name)) {
                throw new Error(`Folder '${folder.name}' has ${FILE_NAME_EXAMPLES} but no
${FILE_NAME_DEFINITIONS}, and no [${FILTERED_TABLE_ANCHOR}]: # marker includes it.`);
            }
        }
    } catch (e) {
        console.error('ERROR:', e);
        process.exit(1);
    }
})();

/** Reads and validates a folder's examples.json. */
function loadExamples(dir: string): Examples {
    const fileContent = fs.readFileSync(path.join(dir, FILE_NAME_EXAMPLES), 'utf-8');
    return SCHEMA_EXAMPLES.parse(JSON.parse(fileContent));
}

/** Groups examples by their anchor, keeping the order of first appearance. */
function groupByAnchor(examplesData: Examples): { [anchor: string]: Examples[] } {
    const tables: { [anchor: string]: Examples[] } = {};
    for (const [ghxName, example] of Object.entries(examplesData)) {
        const { anchor } = example;
        if (anchor === FILTERED_TABLE_ANCHOR) {
            throw new Error(
                `'${FILTERED_TABLE_ANCHOR}' is reserved and cannot be used as an example anchor.`
            );
        }
        if (!tables[anchor]) tables[anchor] = [];
        tables[anchor].push({ [ghxName]: example });
    }
    return tables;
}

/**
 * Rewrites the file paths of examples from another folder (the main file key, ghFiles, files and
 * thumbnail) so they are relative to the page that displays them.
 */
function rebaseExamples(examplesData: Examples, fromDir: string, toDir: string): Examples {
    const rebase = (p: string) =>
        /^[a-z][a-z0-9+.-]*:/i.test(p)
            ? p
            : path.relative(toDir, path.resolve(fromDir, p)).split(path.sep).join('/');
    const rebaseAll = (record: Record<string, string>) =>
        Object.fromEntries(Object.entries(record).map(([label, p]) => [label, rebase(p)]));

    return Object.fromEntries(
        Object.entries(examplesData).map(([ghxName, example]) => [
            rebase(ghxName),
            {
                ...example,
                thumbnail: example.thumbnail && rebase(example.thumbnail),
                ghFiles: rebaseAll(example.ghFiles),
                files: rebaseAll(example.files),
            },
        ])
    );
}

/** Escapes a string for use in HTML text or a double-quoted attribute. */
function escapeHtml(value: string): string {
    return value
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/** Turns an anchor such as `full-workflows` into a filter label such as `Full workflows`. */
function anchorToLabel(anchor: string): string {
    const words = anchor.replace(/[-_]+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Creates one table holding all examples of a chapter, preceded by a filter bar with one filter
 * per anchor (in order of first appearance in examples.json). Filters link to `#<anchor>`, so a
 * filtered view can be shared by URL. Filtering is done client side by `theme/example-filter.js`;
 * without JavaScript all rows stay visible. With only one anchor, the filter bar is omitted.
 */
function createFilteredTable(tables: { [anchor: string]: Examples[] }): string {
    if (tables['all']) {
        throw new Error("'all' is reserved for the filter showing every example in a filtered table.");
    }
    const all = Object.values(tables).flat();

    // A single category has nothing to filter: render a plain table, no filter bar.
    if (Object.keys(tables).length < 2) {
        return createTable(all);
    }

    const link = (filter: string, label: string, count: number) =>
        `<a href="#${encodeURIComponent(filter)}" data-filter="${escapeHtml(filter)}">` +
        `${escapeHtml(label)}<span class="count">${count}</span></a>`;

    const filters = [
        link('all', 'All', all.length),
        ...Object.entries(tables).map(([anchor, examples]) =>
            link(anchor, anchorToLabel(anchor), examples.length)
        ),
    ];

    const filterBar =
        '<div class="example-filter" role="group" aria-label="Filter examples">\n' +
        filters.join('\n') +
        '\n</div>\n\n';

    return filterBar + createTable(all, true);
}

/** Converts a numeric rating (1-3) into a compact star marker with a text label. */
function ratingToStars(rating: number): string {
    const labels = ['', 'Beginner', 'Intermediate', 'Expert'];
    const filled = Math.min(Math.max(rating, 0), 3);
    const label = labels[filled] ?? '';
    const on = '★'.repeat(filled);
    const off = '☆'.repeat(3 - filled);
    return `<span class="level" title="${label}"><span class="on">${on}</span><span class="off">${off}</span></span>`;
}

/** Renders a short action link. Description prose stays ordinary markdown. */
function chip(label: string, href: string): string {
    const external = /^https?:/i.test(href);
    const extra = external ? ' target="_blank" rel="noopener noreferrer"' : '';
    const safeHref = href.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    return `<a class="chip" href="${safeHref}"${extra}>${label}</a>`;
}

/**
 * Joins a short, fixed set of chips into a row that never wraps (e.g. Docs + Video), so the
 * description column absorbs the remaining width instead. Empty when there are no chips.
 */
function chipRow(chips: string[]): string {
    const present = chips.filter(Boolean);
    return present.length ? `<span class="chip-row">${present.join(' ')}</span>` : '';
}

/** Creates an optional action link for boolean-or-string example metadata fields. */
function createOptionalLink(label: string, value: false | string): string {
    return value ? chip(label, value) : '';
}

/**
 * Creates a markdown table from the given examples, including conditional resources column if any
 * example has links.
 * @param examples The examples to include in the table, grouped by their anchor.
 * @param tagCategory When true, each row's ref cell carries a `data-category` attribute holding
 *   the example's anchor, which the filter script uses to show/hide rows.
 */
function createTable(examples: Examples[], tagCategory = false): string {
    const hasResources = examples.some((example) =>
        Object.values(example).some((e) => e.docLink || e.videoLink)
    );
    const hasFiles = examples.some((example) =>
        Object.values(example).some((e) => e.files && Object.keys(e.files).length > 0)
    );

    const columns = [
        'Ref',
        ...(hasResources ? ['Resources'] : []),
        'Description',
        'ShapeDiver links',
        'Grasshopper definition',
        ...(hasFiles ? ['Files'] : []),
        'Level',
    ];

    const header = `| ${columns.join(' | ')} |\n| ${columns.map(() => '---').join(' | ')} |\n`;

    const rows = examples.map((example) => {
        const [[ghxName, data]] = Object.entries(example);
        const categoryAttr = tagCategory ? ` data-category="${escapeHtml(data.anchor)}"` : '';
        const ref = `<span class="ref"${categoryAttr}>${ghxName.split('/').at(-1)!.split('-')[0]}</span>`;
        const resourceCell = hasResources
            ? chipRow([
                  createOptionalLink('Docs', data.docLink),
                  createOptionalLink('Video', data.videoLink),
              ])
            : null;
        const appUrl = createAppUrl(data.slug, data.appLink);
        const shapeDiverLinks = chipRow([
            data.modelLink ? chip('Model', `https://www.shapediver.com/app/m/${data.slug}`) : '',
            appUrl ? chip('App', appUrl) : '',
        ]);
        const ghDefinitionCell = [
            chip('Download', ghxName),
            ...Object.entries(data.ghFiles).map(([name, path]) => chip(name, path)),
        ].join(' ');
        const filesCell = Object.entries(data.files)
            .map(([name, path]) => chip(name, path))
            .join(' ');

        const cells = [
            ref,
            ...(resourceCell !== null ? [resourceCell] : []),
            data.description,
            shapeDiverLinks,
            ghDefinitionCell,
            ...(hasFiles ? [filesCell] : []),
            ratingToStars(data.rating),
        ];

        return `| ${cells.join(' | ')} |`;
    });

    return header + rows.join('\n') + '\n';
}
