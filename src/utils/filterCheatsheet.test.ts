import { filterCheatsheet, matchingColumnName, parseQuery } from './filterCheatsheet';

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
