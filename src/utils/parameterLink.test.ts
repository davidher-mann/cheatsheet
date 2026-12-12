import { parameterLink } from './parameterLink';
import { filterCheatsheet } from './filterCheatsheet';
import Category from '../modules/models/category';
import cheatsheet from '../modules/cheatsheet.json';

describe('parameterLink', () => {
    test('links to the page filtered to the parameter', () => {
        expect(parameterLink('tna', 'https://example.com')).toBe('https://example.com/?q=parameter:tna');
    });

    test('keeps the case and leaves URL-safe names as they are', () => {
        expect(parameterLink('Content-Type', 'https://example.com')).toBe('https://example.com/?q=parameter:Content-Type');
    });

    test('encodes characters that would break the query string', () => {
        expect(parameterLink('a&b c', 'https://example.com')).toBe('https://example.com/?q=parameter:a%26b%20c');
    });

    test('every parameter\'s link finds exactly that parameter', () => {
        const data = cheatsheet as Category[];
        data.flatMap(category => category.content).forEach(({ parameter }) => {
            const q = new URL(parameterLink(parameter, 'https://example.com')).searchParams.get('q') ?? '';
            const found = filterCheatsheet(data, q)
                .flatMap(category => category.content)
                .filter(subcategory => subcategory.table.length > 0)
                .map(subcategory => subcategory.parameter);
            expect(found).toEqual([parameter]);
        });
    });
});
