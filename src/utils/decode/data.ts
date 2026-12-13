// The cheat sheet data as the decoder sees it: one flat list of parameters, each with its table
// turned into named fields. Built once from src/modules/cheatsheet.json, the same file the page
// shows, so the decoder never disagrees with the cheat sheet.

import cheatsheetJson from '../../modules/cheatsheet.json';
import Category from '../../modules/models/category';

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
    // true when the docs require it. requiredFor names the event type when it is required only
    // for that event type (e.g. se_ca for e=se); without requiredFor it is required for every event.
    required: boolean;
    requiredFor?: string;
    // An HTTP header rather than a payload parameter (Content-Type, SP-Anonymous, Cookie).
    header: boolean;
    type?: string;
    columnName?: string;
    allowedValues?: string;
    storedAs?: string;
}

const cell = (table: string[][], label: string): string | undefined => {
    const row = table.find(([name]) => name === label);
    return row ? row[1] : undefined;
};

const toParameter = (item: Category['content'][number]): Parameter => {
    const scoped = EVENT_SCOPED_PREFIXES.find(({ prefix }) => item.parameter.startsWith(prefix));
    const required = item.required === true;
    return {
        parameter: item.parameter,
        title: item.title,
        required,
        ...(required && scoped ? { requiredFor: scoped.event } : {}),
        header: cell(item.table, 'header:') !== undefined,
        type: cell(item.table, 'type:'),
        columnName: cell(item.table, 'column_name:'),
        allowedValues: cell(item.table, 'allowed values:'),
        storedAs: cell(item.table, 'stored as:'),
    };
};

export const PARAMETERS: Parameter[] = [];
cheatsheet.forEach(category => {
    category.content.forEach(item => PARAMETERS.push(toParameter(item)));
});

// Payload parameters are case sensitive (e, eid …). Headers are left out: the Cookie header and
// the cookie parameter share a name, and a header is never a payload field.
const payloadByName: { [name: string]: Parameter } = {};
PARAMETERS.forEach(p => {
    if (!p.header) payloadByName[p.parameter] = p;
});

// The payload parameter with exactly this name, or undefined.
export const getPayloadParameter = (name: string): Parameter | undefined =>
    Object.prototype.hasOwnProperty.call(payloadByName, name) ? payloadByName[name] : undefined;

// "ue → unstruct, pv → page_view, …" from the e parameter, as a map: pv → page_view.
export const EVENT_TYPES: { [code: string]: string } = {};
const eventParameter = getPayloadParameter('e');
if (eventParameter && eventParameter.storedAs) {
    eventParameter.storedAs.split(',').forEach(pair => {
        const [code, stored] = pair.split('→').map(s => s.trim());
        if (code && stored) EVENT_TYPES[code] = stored;
    });
}
