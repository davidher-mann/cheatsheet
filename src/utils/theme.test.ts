import { getThemeName, isDarkMode } from './theme';

describe('theme helpers for code outside the home page', () => {
    afterEach(() => {
        document.documentElement.classList.remove('dark');
        window.localStorage.clear();
    });

    test('report the theme the page shows, not the saved one', () => {
        // Saved value says dark, the page shows light (the visitor just switched, or storage is blocked).
        window.localStorage.setItem('darkMode', 'true');
        document.documentElement.classList.remove('dark');
        expect(isDarkMode()).toBe(false);
        expect(getThemeName()).toBe('light');

        document.documentElement.classList.add('dark');
        expect(isDarkMode()).toBe(true);
        expect(getThemeName()).toBe('dark');
    });
});
