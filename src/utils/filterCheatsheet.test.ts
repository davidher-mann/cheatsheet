import { filterCheatsheet, isActiveSearch, matchingColumnName, operatorValues, parseQuery, splitOperator, suggestValues } from './filterCheatsheet';

const data: any[] = [{
    title: 'Layout',
    content: [
        { title: 'Container', description: 'Fixes width', table: [['container', 'width: 100%'], ['sm', 'max-width: 640px']] },
        { title: 'Flex', description: 'Flexbox', table: [['flex', 'display: flex']] },
    ],
}];

test('keeps whole table when title or description matches, ignoring case', () => {
    const result = filterCheatsheet(data, 'CONTAINER');
    expect(result[0].content[0].table).toHaveLength(2);
    expect(result[0].content[1].table).toHaveLength(0);
});

test('filters rows when only cells match', () => {
    const result = filterCheatsheet(data, 'max-width');
    expect(result[0].content[0].table).toEqual([['sm', 'max-width: 640px']]);
});

test('ignores row labels', () => {
    const labelled: any[] = [{
        title: 'Events',
        content: [{ title: 'Page', description: 'URL', table: [['column_name:', 'page_url'], ['type:', 'text']] }],
    }];
    const result = filterCheatsheet(labelled, 'co');
    expect(result[0].content[0].table).toHaveLength(0);
});

test('a short query like "co" does not match every entry in the real data', () => {
    const cheatsheet = require('../modules/cheatsheet.json');
    const all = cheatsheet.flatMap((category: any) => category.content);
    const visible = filterCheatsheet(cheatsheet, 'co')
        .flatMap((category: any) => category.content)
        .filter((subcategory: any) => subcategory.table.length > 0);
    expect(visible.length).toBeLessThan(all.length / 2);
    expect(visible.map((subcategory: any) => subcategory.parameter)).toEqual(expect.arrayContaining(['co', 'tr_co', 'cookie']));
});

test('empty search keeps everything', () => {
    expect(filterCheatsheet(data, '')).toEqual(data);
});

test('finds Snowplow parameters case-insensitively in the real data', () => {
    const cheatsheet = require('../modules/cheatsheet.json');
    const visible = filterCheatsheet(cheatsheet, 'TIMESTAMP')
        .flatMap((category: any) => category.content)
        .filter((subcategory: any) => subcategory.table.length > 0)
        .map((subcategory: any) => subcategory.parameter);
    expect(visible).toEqual(expect.arrayContaining(['dtm', 'stm', 'ttm']));
});

test('finds subcategories by their parameter name', () => {
    const cheatsheet = require('../modules/cheatsheet.json');
    const visible = filterCheatsheet(cheatsheet, 'refr')
        .flatMap((category: any) => category.content)
        .filter((subcategory: any) => subcategory.table.length > 0)
        .map((subcategory: any) => subcategory.parameter);
    expect(visible).toContain('refr');
});

const visibleParameters = (query: string) => filterCheatsheet(require('../modules/cheatsheet.json'), query)
    .flatMap((category: any) => category.content)
    .filter((subcategory: any) => subcategory.table.length > 0)
    .map((subcategory: any) => subcategory.parameter);

test('parameter: returns only the exact parameter, with its whole table', () => {
    expect(visibleParameters('parameter:dtm')).toEqual(['dtm']);
    expect(visibleParameters('parameter:co')).toEqual(['co']);
    const [dtm] = filterCheatsheet(require('../modules/cheatsheet.json'), 'parameter:dtm')
        .flatMap((category: any) => category.content)
        .filter((subcategory: any) => subcategory.parameter === 'dtm');
    expect(dtm.table.length).toBeGreaterThan(1);
});

test('parameter: ignores case and spaces after the colon', () => {
    expect(visibleParameters('Parameter: DTM')).toEqual(['dtm']);
});

test('parameter: prefers parameters with the exact case', () => {
    // "cookie" is the tracker parameter, "Cookie" the HTTP header entry.
    expect(visibleParameters('parameter:cookie')).toEqual(['cookie']);
    expect(visibleParameters('parameter:Cookie')).toEqual(['Cookie']);
});

test('parameter: falls back to ignoring case when no parameter has the exact case', () => {
    expect(visibleParameters('parameter:DTM')).toEqual(['dtm']);
    expect(visibleParameters('parameter:COOKIE')).toEqual(['cookie', 'Cookie']);
});

test('parameter: with an unknown name matches nothing', () => {
    expect(visibleParameters('parameter:dt')).toEqual([]);
});

test('a bare parameter: keeps everything', () => {
    const cheatsheet = require('../modules/cheatsheet.json');
    expect(filterCheatsheet(cheatsheet, 'parameter:')).toEqual(cheatsheet);
});

test('parseQuery only treats a leading parameter: as the operator', () => {
    expect(parseQuery('parameter:dtm')).toEqual({ text: '', operator: 'parameter', value: 'dtm' });
    expect(parseQuery('COLUMN: page_url')).toEqual({ text: '', operator: 'column', value: 'page_url' });
    expect(parseQuery('page parameter:dtm')).toEqual({ text: 'page parameter:dtm' });
});

test('column: returns only the entries with exactly that warehouse column', () => {
    expect(visibleParameters('column:page_url')).toEqual(['url']);
    expect(visibleParameters('column:page')).toEqual([]);
    expect(visibleParameters('column:tr_country')).toEqual(['tr_co']);
});

test('column: finds one of several names in a cell', () => {
    expect(visibleParameters('column:doc_height')).toEqual(['ds']);
});

test('column: treats <…> in a column template as any text', () => {
    expect(visibleParameters('column:contexts_com_acme_cart_1')).toEqual(expect.arrayContaining(['cx', 'co']));
    expect(matchingColumnName('contexts_<vendor>_<name>_<major>', 'contexts_com_acme_cart_1')).toBe('contexts_<vendor>_<name>_<major>');
    expect(matchingColumnName('doc_width and doc_height', 'doc_width')).toBe('doc_width');
    expect(matchingColumnName('page_url', 'page_ur')).toBeUndefined();
});

test('splitOperator also splits an operator whose value is still empty', () => {
    expect(splitOperator('parameter:')).toEqual({ operator: 'parameter', value: '' });
    expect(splitOperator(' Column: page ')).toEqual({ operator: 'column', value: 'page' });
    expect(splitOperator('dtm')).toBeUndefined();
    expect(splitOperator('par')).toBeUndefined();
});

describe('value suggestions', () => {
    const sheet: any[] = [{
        title: 'Events',
        content: [
            { title: 'Event', parameter: 'e', table: [['column_name:', 'event']] },
            { title: 'Event ID', parameter: 'eid', table: [['column_name:', 'event_id']] },
            { title: 'Cookies', parameter: 'cookie', table: [['column_name:', 'br_cookies']] },
            { title: 'Cookie header', parameter: 'Cookie', table: [['type:', 'header']] },
            { title: 'Page size', parameter: 'ds', table: [['column_name:', 'doc_width and doc_height']] },
            { title: 'Contexts (base64)', parameter: 'cx_first', table: [['column_name:', 'contexts_<vendor>_<name>_<major>']] },
            { title: 'Contexts', parameter: 'cx', table: [['column_name:', 'contexts_<vendor>_<name>_<major>']] },
        ],
    }];

    test('lists every parameter once, keeping names that differ only by case', () => {
        expect(operatorValues(sheet, 'parameter').map(s => s.value)).toEqual(['e', 'eid', 'cookie', 'Cookie', 'ds', 'cx_first', 'cx']);
        expect(operatorValues(sheet, 'parameter')[1]).toEqual({ value: 'eid', insert: 'eid', complete: true, title: 'Event ID' });
    });

    test('lists every column name once with the titles of all its parameters, splitting cells and offering only the fixed start of a template', () => {
        const columns = operatorValues(sheet, 'column');
        expect(columns.map(s => s.value)).toEqual(['event', 'event_id', 'br_cookies', 'doc_width', 'doc_height', 'contexts_<vendor>_<name>_<major>']);
        expect(columns[5]).toEqual({ value: 'contexts_<vendor>_<name>_<major>', insert: 'contexts_', complete: false, title: 'Contexts' });
    });

    test('offers names starting with the typed text, ignoring case', () => {
        const parameters = operatorValues(sheet, 'parameter');
        expect(suggestValues(parameters, '', 'parameter').map(s => s.value)).toHaveLength(7);
        expect(suggestValues(parameters, 'C', 'parameter').map(s => s.value)).toEqual(['cookie', 'Cookie', 'cx_first', 'cx']);
    });

    test('offers a parameter containing the text elsewhere only when none starts with it', () => {
        const parameters = operatorValues(sheet, 'parameter');
        // "e" would otherwise also offer cookie and Cookie.
        expect(suggestValues(parameters, 'e', 'parameter').map(s => s.value)).toEqual(['eid']);
        expect(suggestValues(parameters, 'id', 'parameter').map(s => s.value)).toEqual(['eid']);
        expect(suggestValues(parameters, 'x', 'parameter').map(s => s.value)).toEqual(['cx_first', 'cx']);
    });

    test('leaves out the name typed exactly, with its case', () => {
        const parameters = operatorValues(sheet, 'parameter');
        expect(suggestValues(parameters, 'e', 'parameter').map(s => s.value)).toEqual(['eid']);
        expect(suggestValues(parameters, 'cookie', 'parameter').map(s => s.value)).toEqual(['Cookie']);
    });

    test('a whole name typed exactly starts with itself, so names merely containing it are not offered', () => {
        const parameters = ['uid', 'duid', 'tnuid'].map(name => ({ value: name, insert: name, complete: true, title: name }));
        expect(suggestValues(parameters, 'uid', 'parameter')).toEqual([]);
        expect(suggestValues(parameters, 'ui', 'parameter').map(s => s.value)).toEqual(['uid']);
    });

    test('offers column names with a later word starting with the text after those starting with it', () => {
        const columns = operatorValues(sheet, 'column');
        expect(suggestValues(columns, 'co', 'column').map(s => s.value)).toEqual(['contexts_<vendor>_<name>_<major>', 'br_cookies']);
        expect(suggestValues(columns, 'id', 'column').map(s => s.value)).toEqual(['event_id']);
        expect(suggestValues(columns, 'W', 'column').map(s => s.value)).toEqual(['doc_width']);
        // Only when no word starts with it, the names containing it.
        expect(suggestValues(columns, 'idth', 'column').map(s => s.value)).toEqual(['doc_width']);
    });

    test('counts the id in a joined userid as a word of its own', () => {
        const columns = ['event_id', 'domain_userid', 'domain_sessionid', 'width_id_x', 'useridx'].map(name => ({ value: name, insert: name, complete: true, title: name }));
        expect(suggestValues(columns, 'id', 'column').map(s => s.value)).toEqual(['event_id', 'domain_userid', 'width_id_x']);
        expect(suggestValues(columns, 'user', 'column').map(s => s.value)).toEqual(['useridx', 'domain_userid']);
        expect(suggestValues(columns, 'user_id', 'column')).toEqual([]);
        expect(suggestValues(columns, 'id', 'parameter').map(s => s.value)).toEqual(['event_id', 'domain_userid', 'domain_sessionid', 'width_id_x', 'useridx']);
    });

    test('in the real data, "parameter:co" offers no tr_co and "parameter:e" only names starting with e', () => {
        const cheatsheet = require('../modules/cheatsheet.json');
        const parameters = operatorValues(cheatsheet, 'parameter');
        expect(suggestValues(parameters, 'co', 'parameter').map(s => s.value)).not.toContain('tr_co');
        expect(suggestValues(parameters, 'e', 'parameter').every(s => s.value.toLowerCase().startsWith('e'))).toBe(true);
    });

    test('keeps a template while the rest of the name is typed, picking it then changes nothing', () => {
        const columns = operatorValues(sheet, 'column');
        const template = { value: 'contexts_<vendor>_<name>_<major>', complete: false, title: 'Contexts' };
        expect(suggestValues(columns, 'contexts_', 'column')).toEqual([{ ...template, insert: 'contexts_' }]);
        expect(suggestValues(columns, 'contexts_com_acme', 'column')).toEqual([{ ...template, insert: 'contexts_com_acme' }]);
        expect(suggestValues(columns, 'Contexts_Com', 'column')).toEqual([{ ...template, insert: 'Contexts_Com' }]);
        // Before its fixed start is typed, picking it inserts that start.
        expect(suggestValues(columns, 'contexts', 'column')).toEqual([{ ...template, insert: 'contexts_' }]);
        // Once the name fills the whole template, it is no longer suggested.
        expect(suggestValues(columns, 'contexts_com_acme_cart_1', 'column')).toEqual([]);
        expect(suggestValues(columns, 'Contexts_Com_Acme_Cart_1', 'column')).toEqual([]);
    });
});

test('a bare operator is not an active search', () => {
    expect(isActiveSearch('')).toBe(false);
    expect(isActiveSearch('parameter:')).toBe(false);
    expect(isActiveSearch('Column: ')).toBe(false);
    expect(isActiveSearch('parameter:dtm')).toBe(true);
    expect(isActiveSearch('timestamp')).toBe(true);
    expect(isActiveSearch('param')).toBe(true);
});
