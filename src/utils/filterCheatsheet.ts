import Category from '../modules/models/category';
import Subcategory from '../modules/models/subcategory';

// A query is either free text, or "<operator>:<value>" for an exact match on one field.
export const OPERATORS = ['parameter', 'column'] as const;
export type Operator = typeof OPERATORS[number];
export type Search = { text: string; operator?: undefined } | { text: ''; operator: Operator; value: string };

const OPERATOR_QUERY = new RegExp(`^(${OPERATORS.join('|')}):\\s*(.*)$`, 'i');

export const parseQuery = (query: string): Search => {
    const match = query.trim().match(OPERATOR_QUERY);
    if (match) {
        const value = match[2].trim();
        // A bare "parameter:" (still being typed) filters nothing, like an empty search.
        return value ? { text: '', operator: match[1].toLowerCase() as Operator, value } : { text: '' };
    }
    return { text: query };
};

const COLUMN_LABEL = 'column_name:';

// A column cell can hold several names ("doc_width and doc_height") and templates
// ("contexts_<vendor>_<name>_<major>", where each <…> stands for any text).
// Returns the name in the cell that `value` matches exactly (ignoring case), if any.
export const matchingColumnName = (cell: string, value: string): string | undefined => {
    const wanted = value.toLowerCase();
    return cell.split(/\s*(?:,|\band\b)\s*/).find(name => {
        const pattern = name.toLowerCase()
            .split(/<[^>]*>/)
            .map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
            .join('.+');
        return new RegExp(`^${pattern}$`).test(wanted);
    });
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
