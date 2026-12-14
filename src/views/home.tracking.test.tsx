import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Home from './home';
import {
    trackBulkAction,
    trackCheatsheetSearch,
    trackParameterInteraction,
    trackRoutePageView,
    updateCheatsheetContext,
} from '../tracking/snowplow';

jest.mock('../tracking/snowplow', () => ({
    trackBulkAction: jest.fn(),
    trackCheatsheetSearch: jest.fn(),
    trackParameterInteraction: jest.fn(),
    trackRoutePageView: jest.fn(),
    updateCheatsheetContext: jest.fn(),
}));
jest.mock('../utils/copyTextToClipboard', () => ({ copyTextToClipboard: jest.fn().mockResolvedValue(undefined) }));

const lastContext = () => (updateCheatsheetContext as jest.Mock).mock.calls
    .reduce((context, [patch]) => ({ ...context, ...patch }), {});

describe('Home usage tracking', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        window.matchMedia = jest.fn().mockReturnValue({ matches: false }) as any;
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    const renderHome = (url = '/') => render(<MemoryRouter initialEntries={[url]}><Home /></MemoryRouter>);
    const type = (text: string) =>
        fireEvent.change(screen.getByRole('combobox', { name: 'Search parameters' }), { target: { value: text } });

    test('the page view is tracked once, after the context describes the page', () => {
        renderHome();
        expect(trackRoutePageView).toHaveBeenCalledTimes(1);
        expect(trackRoutePageView).toHaveBeenCalledWith('cheatsheet', expect.any(String));
        const contextCall = (updateCheatsheetContext as jest.Mock).mock.invocationCallOrder[0];
        expect(contextCall).toBeLessThan((trackRoutePageView as jest.Mock).mock.invocationCallOrder[0]);
        expect(lastContext()).toMatchObject({ view: 'cheatsheet', theme: 'dark', active_filter_length: 0 });
        expect(lastContext().visible_parameter_count).toBeGreaterThan(0);
        expect(trackCheatsheetSearch).not.toHaveBeenCalled();
    });

    test('a search is tracked once, after the typing pause, with its result counts', () => {
        renderHome();
        type('times');
        type('timestamp');
        expect(trackCheatsheetSearch).not.toHaveBeenCalled();
        act(() => { jest.advanceTimersByTime(650); });
        expect(trackCheatsheetSearch).toHaveBeenCalledTimes(1);
        const [term, results, categories] = (trackCheatsheetSearch as jest.Mock).mock.calls[0];
        expect(term).toBe('timestamp');
        expect(results).toBeGreaterThan(0);
        expect(categories).toBeGreaterThan(0);
        expect(lastContext()).toMatchObject({ active_filter_length: 9, visible_parameter_count: results });
    });

    test('a search from the URL is tracked too, and is part of the page view context', () => {
        renderHome('/?q=parameter:dtm');
        expect(lastContext()).toMatchObject({ active_filter_length: 13, visible_parameter_count: 1 });
        act(() => { jest.advanceTimersByTime(650); });
        expect(trackCheatsheetSearch).toHaveBeenCalledWith('parameter:dtm', 1, 1);
    });

    test('a search without results is tracked with zero results', () => {
        renderHome();
        type('zzzznomatch');
        act(() => { jest.advanceTimersByTime(650); });
        expect(trackCheatsheetSearch).toHaveBeenCalledWith('zzzznomatch', 0, 0);
    });

    test('a half-typed operator is not tracked as a search', () => {
        renderHome();
        type('colum');
        act(() => { jest.advanceTimersByTime(2000); });
        expect(trackCheatsheetSearch).not.toHaveBeenCalled();
    });

    test('expand all, collapse all and clearing the search are tracked as bulk actions', () => {
        renderHome();
        fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
        fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
        type('timestamp');
        fireEvent.click(screen.getByRole('button', { name: /clear/i }));
        expect((trackBulkAction as jest.Mock).mock.calls.map(([action]) => action))
            .toEqual(['expand_all', 'collapse_all', 'clear_search']);
    });

    test('"Expand all" opens every parameter and "Collapse all" closes them, without a parameter interaction', () => {
        renderHome();
        const openPanels = () => document.querySelectorAll('[id^="panel-"]:not([hidden])').length;
        const panels = document.querySelectorAll('[id^="panel-"]').length;
        expect(panels).toBeGreaterThan(0);
        expect(openPanels()).toBe(0);
        fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
        expect(openPanels()).toBe(panels);
        fireEvent.click(screen.getByRole('button', { name: 'Collapse all' }));
        expect(openPanels()).toBe(0);
        expect(trackParameterInteraction).not.toHaveBeenCalled();
    });

    test('a pasted tracker request is never tracked: not as a search, not when handed to the decoder', () => {
        renderHome();
        const request = 'https://collector.example.com/i?e=pv&aid=example-web&duid=85094061-f702-4b62-a46d-20f7226b4741';
        type(request);
        act(() => { jest.advanceTimersByTime(5000); });
        expect(trackCheatsheetSearch).not.toHaveBeenCalled();

        fireEvent.click(screen.getByRole('button', { name: /Decode this request/ }));
        act(() => { jest.advanceTimersByTime(5000); });
        expect(trackCheatsheetSearch).not.toHaveBeenCalled();
        // Handing the request over empties the field, but the visitor did not clear a search.
        expect(trackBulkAction).not.toHaveBeenCalledWith('clear_search');
        const tracked = JSON.stringify([trackBulkAction, trackParameterInteraction, updateCheatsheetContext]
            .flatMap(fn => (fn as jest.Mock).mock.calls));
        expect(tracked).not.toContain('collector.example.com');
        expect(tracked).not.toContain('85094061');
    });

    test('the header links are tracked as bulk actions', () => {
        renderHome();
        fireEvent.click(screen.getByRole('link', { name: /Official docs/ }));
        fireEvent.click(screen.getByRole('link', { name: 'Source code on GitHub' }));
        expect((trackBulkAction as jest.Mock).mock.calls.map(([action]) => action))
            .toEqual(['open_official_docs', 'open_github']);
    });

    test('switching the theme updates the context', () => {
        renderHome();
        fireEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }));
        expect(lastContext()).toMatchObject({ theme: 'light' });
    });

    test('opening, copying from and closing a parameter are tracked; opening by search is not', async () => {
        renderHome('/?q=parameter:dtm');
        expect(trackParameterInteraction).not.toHaveBeenCalled();

        const base = { category_title: expect.any(String), parameter_name: 'dtm', subcategory_title: expect.any(String) };
        const header = screen.getByRole('button', { expanded: true });
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: /^Copy Column:/ })); });
        fireEvent.click(screen.getByRole('link', { name: 'Snowplow docs' }));
        fireEvent.click(header);
        fireEvent.click(header);

        expect((trackParameterInteraction as jest.Mock).mock.calls.map(([event]) => event)).toEqual([
            { ...base, action: 'copy_value', copied_field: 'column_name:' },
            { ...base, action: 'doc_click', copied_field: undefined },
            { ...base, action: 'collapse', copied_field: undefined },
            { ...base, action: 'expand', copied_field: undefined },
        ]);
    });
});
