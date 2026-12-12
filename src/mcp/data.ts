// The cheat sheet data as the MCP tools see it: one flat list of parameters, each with its
// category and its table turned into named fields. Built once from src/modules/cheatsheet.json,
// the same file the page and llms.txt use, so the tools never disagree with the site.

import cheatsheetJson from '../modules/cheatsheet.json';
import Category from '../modules/models/category';

const cheatsheet = cheatsheetJson as Category[];

// Event types whose own parameters are required only for that event type. The categories say so
// in their notes ("* Required for structured events."); the parameter prefixes give the mapping.
const EVENT_SCOPED_PREFIXES: { prefix: string; event: string }[] = [
    { prefix: 'tr_', event: 'tr' },
    { prefix: 'ti_', event: 'ti' },
    { prefix: 'se_', event: 'se' },
];

export interface Parameter {
    parameter: string;
    title: string;
    category: string;
    description: string;
    // true when the docs require it. requiredFor names the event type when it is required only
    // for that event type (e.g. se_ca for e=se); without requiredFor it is required for every event.
    required: boolean;
    requiredFor?: string;
    // An HTTP header rather than a payload parameter (Content-Type, SP-Anonymous, Cookie).
    header: boolean;
    type?: string;
    columnName?: string;
    exampleValue?: string;
    allowedValues?: string;
    storedAs?: string;
    docs: string;
}

export interface CategorySummary {
    title: string;
    docs: string;
    note?: string;
    parameters: string[];
}

const cell = (table: string[][], label: string): string | undefined => {
    const row = table.find(([name]) => name === label);
    return row ? row[1] : undefined;
};

const toParameter = (category: Category, item: Category['content'][number]): Parameter => {
    const scoped = EVENT_SCOPED_PREFIXES.find(({ prefix }) => item.parameter.startsWith(prefix));
    const required = item.required === true;
    return {
        parameter: item.parameter,
        title: item.title,
        category: category.title,
        description: item.description,
        required,
        ...(required && scoped ? { requiredFor: scoped.event } : {}),
        header: cell(item.table, 'header:') !== undefined,
        type: cell(item.table, 'type:'),
        columnName: cell(item.table, 'column_name:'),
        exampleValue: cell(item.table, 'example value:'),
        allowedValues: cell(item.table, 'allowed values:'),
        storedAs: cell(item.table, 'stored as:'),
        docs: item.link,
    };
};

export const PARAMETERS: Parameter[] = [];
cheatsheet.forEach(category => {
    category.content.forEach(item => PARAMETERS.push(toParameter(category, item)));
});

// Payload parameters are case sensitive (e, eid …); headers are not. Kept apart because the
// Cookie header and the cookie parameter share a name.
const payloadByName: { [name: string]: Parameter } = {};
const headerByName: { [name: string]: Parameter } = {};
PARAMETERS.forEach(p => {
    if (p.header) headerByName[p.parameter.toLowerCase()] = p;
    else payloadByName[p.parameter] = p;
});

// The payload parameter with exactly this name, or undefined. Headers are not payload fields.
export const getPayloadParameter = (name: string): Parameter | undefined =>
    Object.prototype.hasOwnProperty.call(payloadByName, name) ? payloadByName[name] : undefined;

// The payload parameter with exactly this name, else the header with this name ignoring case.
export const getParameter = (name: string): Parameter | undefined => {
    const payload = getPayloadParameter(name);
    if (payload) return payload;
    const lower = name.toLowerCase();
    return Object.prototype.hasOwnProperty.call(headerByName, lower) ? headerByName[lower] : undefined;
};

// Every column name a cell holds: "doc_width and doc_height" → both.
const columnNames = (p: Parameter): string[] =>
    p.columnName ? p.columnName.split(/\s*(?:,|\band\b)\s*/).filter(Boolean) : [];

// A parameter by its name, or else by its exact warehouse column (ignoring case): lets an agent
// ask for "name_tracker" and get tna. Case differences in a parameter name also match, as a
// last resort, when only one parameter fits.
export const findParameter = (name: string): Parameter | undefined => {
    const wanted = name.trim();
    const exact = getParameter(wanted);
    if (exact) return exact;
    const lower = wanted.toLowerCase();
    const byColumn = PARAMETERS.find(p => columnNames(p).some(c => c.toLowerCase() === lower));
    if (byColumn) return byColumn;
    const byCase = PARAMETERS.filter(p => p.parameter.toLowerCase() === lower);
    return byCase.length === 1 ? byCase[0] : undefined;
};

// Search over parameter, column, title and description, best matches first:
// exact parameter or column, then names starting with the query, then names containing it,
// then titles, then descriptions.
export const searchParameters = (query: string, limit = 10): Parameter[] => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const scored: { p: Parameter; score: number; index: number }[] = [];
    PARAMETERS.forEach((p, index) => {
        const name = p.parameter.toLowerCase();
        const columns = columnNames(p).map(c => c.toLowerCase());
        let score = 0;
        if (name === q || columns.indexOf(q) !== -1) score = 6;
        else if (name.startsWith(q) || columns.some(c => c.startsWith(q))) score = 5;
        else if (name.indexOf(q) !== -1 || columns.some(c => c.indexOf(q) !== -1)) score = 4;
        else if (p.title.toLowerCase().indexOf(q) !== -1) score = 3;
        else if (p.description.toLowerCase().indexOf(q) !== -1) score = 2;
        else if ((p.allowedValues || '').toLowerCase().indexOf(q) !== -1
            || (p.storedAs || '').toLowerCase().indexOf(q) !== -1) score = 1;
        if (score) scored.push({ p, score, index });
    });
    scored.sort((a, b) => b.score - a.score || a.index - b.index);
    return scored.slice(0, limit).map(s => s.p);
};

export const CATEGORIES: CategorySummary[] = cheatsheet.map(c => ({
    title: c.title,
    docs: c.link,
    ...(c.note ? { note: c.note } : {}),
    parameters: c.content.map(p => p.parameter),
}));

// "ue → unstruct, pv → page_view, …" from the e parameter, as a map: pv → page_view.
export const EVENT_TYPES: { [code: string]: string } = {};
const eventParameter = getParameter('e');
if (eventParameter && eventParameter.storedAs) {
    eventParameter.storedAs.split(',').forEach(pair => {
        const [code, stored] = pair.split('→').map(s => s.trim());
        if (code && stored) EVENT_TYPES[code] = stored;
    });
}
