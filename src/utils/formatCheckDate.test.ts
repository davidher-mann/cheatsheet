import { formatCheckDate } from './formatCheckDate';

test('formats the check date as day, short month and year', () => {
    expect(formatCheckDate('2026-12-11')).toBe('11 Dec 2026');
});

test('keeps the day at the start and end of a year', () => {
    expect(formatCheckDate('2027-01-01')).toBe('1 Jan 2027');
    expect(formatCheckDate('2026-12-31')).toBe('31 Dec 2026');
});
