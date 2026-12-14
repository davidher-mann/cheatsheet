import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Route } from 'react-router-dom';
import Usage from './usage';
import { EXAMPLE_REQUEST } from './decode';
import * as tracking from '../tracking/snowplow';

// use-bus ships as an ES module that Jest doesn't transform (jest.mock is hoisted above the imports).
jest.mock('use-bus', () => ({ __esModule: true, default: () => {}, dispatch: () => {} }));
jest.mock('../tracking/snowplow', () => ({
    fireLabEvent: jest.fn(),
    trackBulkAction: jest.fn(),
    trackCheatsheetSearch: jest.fn(),
    trackParameterInteraction: jest.fn(),
    trackRoutePageView: jest.fn(),
    updateCheatsheetContext: jest.fn(),
}));

let url = '';
let state: unknown;

const open = async () => {
    const view = render(
        <MemoryRouter initialEntries={['/usage']}>
            <Route exact path="/usage"><Usage /></Route>
            <Route render={({ location }) => {
                url = location.pathname + location.search;
                state = location.state;
                return null;
            }} />
        </MemoryRouter>
    );
    // The overview request fails (no collector in the test), and the page settles in local mode.
    await act(async () => {});
    return view;
};

const searchField = () => screen.getByRole('combobox', { name: 'Search parameters' }) as HTMLInputElement;

describe('Usage page header', () => {
    const originalFetch = global.fetch;

    beforeEach(() => {
        jest.clearAllMocks();
        global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;
    });

    afterEach(() => {
        global.fetch = originalFetch;
    });

    test('shows the shared header: the title that links home, the search, Decode and the theme switch', async () => {
        await open();
        const banner = screen.getByRole('banner');
        expect(banner).toHaveTextContent('Tracker Protocol Cheat Sheet');
        expect(screen.getByRole('link', { name: 'Tracker Protocol cheat sheet for Snowplow, home' })).toHaveAttribute('href', '/');
        expect(searchField()).toBeInTheDocument();
        expect(screen.getByRole('link', { name: 'Decode' })).toHaveAttribute('href', '/decode');
        expect(screen.getByRole('link', { name: 'Source code on GitHub' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: /Switch to (light|dark) mode/ })).toBeInTheDocument();
        // The page's own header is gone, with its link back.
        expect(screen.getAllByRole('banner')).toHaveLength(1);
        expect(screen.queryByText(/Back to Cheatsheet/)).not.toBeInTheDocument();
    });

    test('keeps the page title and its controls, now under the header', async () => {
        await open();
        expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Live Usage');
        const main = screen.getByRole('main');
        expect(main).toContainElement(screen.getByRole('group', { name: 'Analytics timeframe' }));
        expect(main).toContainElement(screen.getByRole('button', { name: 'Refresh' }));
        expect(screen.getByRole('banner')).not.toContainElement(screen.getByRole('button', { name: 'Refresh' }));
    });

    test('the header search stays on /usage while typing and opens the cheat sheet on Enter', async () => {
        await open();
        const search = searchField();
        ['pa', 'parameter:p', 'column:page_url'].forEach(typed => {
            fireEvent.change(search, { target: { value: typed } });
            expect(url).toBe('/usage');
        });
        act(() => { search.focus(); });
        fireEvent.keyDown(search, { key: 'Enter' });
        expect(url).toBe('/?q=column:page_url');
    });

    test('a request pasted into the header search goes to the decoder, never into a URL, untracked', async () => {
        await open();
        fireEvent.change(searchField(), { target: { value: EXAMPLE_REQUEST } });
        expect(url).toBe('/decode');
        expect(state).toEqual({ input: EXAMPLE_REQUEST });
        expect(tracking.trackCheatsheetSearch).not.toHaveBeenCalled();
        const tracked = JSON.stringify(
            Object.values(tracking).flatMap(fn => (jest.isMockFunction(fn) ? fn.mock.calls : []))
        );
        expect(tracked).not.toContain('collector.example.com');
    });

    test('switching the theme applies it to the page and updates the context', async () => {
        await open();
        expect(document.documentElement).toHaveClass('dark');
        fireEvent.click(screen.getByRole('button', { name: 'Switch to light mode' }));
        expect(document.documentElement).not.toHaveClass('dark');
        expect(tracking.updateCheatsheetContext).toHaveBeenLastCalledWith({ theme: 'light' });
        fireEvent.click(screen.getByRole('button', { name: 'Switch to dark mode' }));
        expect(document.documentElement).toHaveClass('dark');
    });
});
