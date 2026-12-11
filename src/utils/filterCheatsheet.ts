import Category from '../modules/models/category';
import Subcategory from '../modules/models/subcategory';

// A query is either free text, or "<operator>:<value>" for an exact match on one field.
export const OPERATORS = ['parameter', 'column'] as const;
export type Operator = typeof OPERATORS[number];
export type Search = { text: string; operator?: undefined } | { text: ''; operator: Operator; value: string };

const OPERATOR_QUERY = new RegExp(`^(${OPERATORS.join('|')}):\\s*(.*)$`, 'i');

// "parameter:dt" → { operator: 'parameter', value: 'dt' }, also while the value is still empty
// ("parameter:" → value ''). Anything else → undefined.
export const splitOperator = (query: string): { operator: Operator; value: string } | undefined => {
    const match = query.trim().match(OPERATOR_QUERY);
    return match ? { operator: match[1].toLowerCase() as Operator, value: match[2].trim() } : undefined;
};

export const parseQuery = (query: string): Search => {
    const split = splitOperator(query);
    if (split) {
        // A bare "parameter:" (still being typed) filters nothing, like an empty search.
        return split.value ? { text: '', operator: split.operator, value: split.value } : { text: '' };
    }
    return { text: query };
};

// Whether the query filters anything: false for an empty query and for a bare "parameter:",
// so the page keeps its collapsed overview until there is something to search for.
export const isActiveSearch = (query: string): boolean => {
    const search = parseQuery(query);
    return search.operator !== undefined || search.text.trim() !== '';
};

const COLUMN_LABEL = 'column_name:';
const COLUMN_NAME_SEPARATOR = /\s*(?:,|\band\b)\s*/;

// A column cell can hold several names ("doc_width and doc_height") and templates
// ("contexts_<vendor>_<name>_<major>", where each <…> stands for any text).
// Returns the name in the cell that `value` matches exactly (ignoring case), if any.
export const matchingColumnName = (cell: string, value: string): string | undefined => {
    const wanted = value.toLowerCase();
    return cell.split(COLUMN_NAME_SEPARATOR).find(name => {
        const pattern = name.toLowerCase()
            .split(/<[^>]*>/)
            .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('.+');
        return new RegExp(`^${pattern}$`).test(wanted);
    });
};

// A value "<operator>:" can be followed by, offered as a suggestion under the search field.
export type Suggestion = {
    // What the row shows: a name, or a column template like "contexts_<vendor>_<name>_<major>".
    value: string;
    // What picking it puts after the operator: the name, or the fixed start of a template ("contexts_").
    insert: string;
    // False for a template: picking it only starts the name, the rest still has to be typed.
    complete: boolean;
    // The title of the parameter it belongs to, e.g. "Device created timestamp".
    title: string;
};

// Every value of the operator, once each, in cheat sheet order. Parameter names differ by case
// ("cookie" and "Cookie" are two parameters); a column cell can hold several names. A column shared
// by several parameters (plain and Base64-encoded entities) takes the shortest of their titles.
export const operatorValues = (cheatsheet: Category[], operator: Operator): Suggestion[] => {
    const byName = new Map<string, Suggestion>();
    cheatsheet.forEach(category => category.content.forEach(subcategory => {
        const names = operator === 'parameter'
            ? [subcategory.parameter ?? '']
            : subcategory.table.filter(([label]) => label === COLUMN_LABEL).flatMap(([, cell]) => cell.split(COLUMN_NAME_SEPARATOR));
        names.filter(Boolean).forEach(name => {
            const known = byName.get(name);
            if (known) {
                if (subcategory.title.length < known.title.length) known.title = subcategory.title;
                return;
            }
            const template = name.indexOf('<');
            byName.set(name, template < 0
                ? { value: name, insert: name, complete: true, title: subcategory.title }
                : { value: name, insert: name.slice(0, template), complete: false, title: subcategory.title });
        });
    }));
    return Array.from(byName.values());
};

// Words written together in a column name, with where the second word starts: "id" in
// domain_userid and network_userid is a word of its own, so "column:id" offers them.
const JOINED_WORDS: [string, number][] = [['userid', 'user'.length]];

// Whether a word of a snake_case name other than the first starts with `wanted`: "url" in "page_url".
const startsLaterWord = (name: string, wanted: string): boolean => {
    for (let underscore = name.indexOf('_'); underscore >= 0; underscore = name.indexOf('_', underscore + 1)) {
        const word = underscore + 1;
        if (name.startsWith(wanted, word)) return true;
        if (JOINED_WORDS.some(([joined, second]) => name.startsWith(joined, word) && name.startsWith(wanted, word + second))) return true;
    }
    return false;
};

// The values that start with the typed text, ignoring case. Column names are made of words, so for
// columns the names with a later word starting with it follow ("co" → br_cookies, tr_country).
// Parameter names are short codes, where a later part is no word: "co" does not offer tr_co.
// Only when no name starts like that are the names containing the text anywhere offered, so
// "parameter:id" still finds eid and duid, without "parameter:e" offering every name with an "e".
// Leaves out the whole name typed exactly, as picking it would change nothing.
// A template whose fixed start is already typed ("contexts_com_acme" for
// "contexts_<vendor>_<name>_<major>") comes first and stays while the rest of the name is typed,
// as a reminder of its shape; its `insert` is then what is typed, so picking it changes nothing.
// Once the typed name fills the whole template ("contexts_com_acme_cart_1") it is left out, so the
// panel can close over the results like after any other whole name.
export const suggestValues = (values: Suggestion[], typed: string, operator: Operator): Suggestion[] => {
    const wanted = typed.toLowerCase();
    const name = (suggestion: Suggestion) => suggestion.value.toLowerCase();
    const isStarted = (suggestion: Suggestion) => !suggestion.complete && wanted.startsWith(suggestion.insert.toLowerCase());
    const starts = (suggestion: Suggestion) => name(suggestion).startsWith(wanted);
    const startsWord = (suggestion: Suggestion) => operator === 'column' && startsLaterWord(name(suggestion), wanted);

    const started = values
        .filter(suggestion => isStarted(suggestion) && matchingColumnName(suggestion.value, typed) === undefined)
        .map(suggestion => ({ ...suggestion, insert: typed }));
    const candidates = values.filter(suggestion => !isStarted(suggestion) && !(suggestion.complete && suggestion.insert === typed));
    const starting = candidates.filter(starts);
    const wordStarting = candidates.filter(suggestion => !starts(suggestion) && startsWord(suggestion));
    // The name typed exactly counts too: after "parameter:url" nothing containing "url" is offered.
    const anyStarts = values.some(suggestion => isStarted(suggestion) || starts(suggestion) || startsWord(suggestion));
    const containing = anyStarts ? [] : candidates.filter(suggestion => name(suggestion).includes(wanted));
    return [...started, ...starting, ...wordStarting, ...containing];
};

const operatorMatches = (subcategory: Subcategory, operator: Operator, value: string, exactCase: boolean): boolean => {
    switch (operator) {
        case 'parameter':
            return exactCase
                ? subcategory.parameter === value
                : (subcategory.parameter ?? '').toLowerCase() === value.toLowerCase();
        case 'column':
            return subcategory.table.some(([label, cell]) => label === COLUMN_LABEL && matchingColumnName(cell, value) !== undefined);
    }
};

// "parameter:dtm" / "column:page_url" keep only the subcategories whose parameter / warehouse
// column is exactly that value, with their whole table. Parameter names are case-sensitive
// ("cookie" is a tracker parameter, "Cookie" an HTTP header), so if some parameter matches with
// the exact case only those are kept; otherwise case is ignored, so "parameter:DTM" finds dtm.
//
// Otherwise, if the search text appears in a subcategory's title, description or parameter the
// whole table is kept, otherwise only the rows whose value contains the text are kept.
// Row labels ("column_name:", "example value:", …) are not searched: almost every table has
// the same ones, so a query like "co" would match everything. Matching is case-insensitive.
export const filterCheatsheet = (cheatsheet: Category[], query: string): Category[] => {
    const search = parseQuery(query);

    if (search.operator) {
        const exactCase = search.operator === 'parameter'
            && cheatsheet.some(category => category.content.some(subcategory => subcategory.parameter === search.value));
        return cheatsheet.map((category: Category) => ({
            ...category,
            content: category.content.map((subcategory: Subcategory) => ({
                ...subcategory,
                table: operatorMatches(subcategory, search.operator, search.value, exactCase) ? subcategory.table : [],
            })),
        }));
    }

    const needle = search.text.toLowerCase();
    const matches = (value: string) => value.toLowerCase().includes(needle);

    return cheatsheet.map((category: Category) => ({
        ...category,
        content: category.content.map((subcategory: Subcategory) => ({
            ...subcategory,
            table: matches(subcategory.title) || matches(subcategory.description) || matches(subcategory.parameter ?? '')
                ? subcategory.table
                : subcategory.table.filter(([, value]) => matches(value)),
        })),
    }));
};
