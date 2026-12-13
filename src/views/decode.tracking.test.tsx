import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Decode, { EXAMPLE_REQUEST } from './decode';
import * as tracking from '../tracking/snowplow';

// use-bus ships as an ES module that Jest doesn't transform (jest.mock is hoisted above the imports).
jest.mock('use-bus', () => ({ __esModule: true, default: () => {}, dispatch: () => {} }));
jest.mock('../tracking/snowplow', () => ({
    trackBulkAction: jest.fn(),
    trackCheatsheetSearch: jest.fn(),
    trackParameterInteraction: jest.fn(),
    trackRoutePageView: jest.fn(),
    updateCheatsheetContext: jest.fn(),
}));

// Everything any tracking function was called with, as one string.
const everythingTracked = () => JSON.stringify(
    Object.values(tracking).flatMap(fn => (jest.isMockFunction(fn) ? fn.mock.calls : []))
);

describe('Decode usage tracking', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        jest.clearAllMocks();
        window.matchMedia = jest.fn().mockReturnValue({ matches: false }) as any;
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    const open = (input?: string) => render(
        <MemoryRouter initialEntries={[{ pathname: '/decode', state: input === undefined ? undefined : { input } }]}>
            <Decode />
        </MemoryRouter>
    );

    test('opening the page is tracked once, as a page view of the decode view', () => {
        open();
        expect(tracking.trackRoutePageView).toHaveBeenCalledTimes(1);
        expect(tracking.trackRoutePageView).toHaveBeenCalledWith('decode', 'Decode a tracker request · Tracker Protocol cheat sheet');
    });

    test('a pasted request is decoded without any tracking of it', () => {
        open();
        fireEvent.change(screen.getByLabelText('Tracker request'), { target: { value: EXAMPLE_REQUEST } });
        act(() => { jest.advanceTimersByTime(5000); });

        // The page view from opening the page, and nothing since.
        expect(tracking.trackRoutePageView).toHaveBeenCalledTimes(1);
        expect(tracking.trackCheatsheetSearch).not.toHaveBeenCalled();
        expect(tracking.trackParameterInteraction).not.toHaveBeenCalled();
        expect(tracking.trackBulkAction).not.toHaveBeenCalled();
        expect(everythingTracked()).not.toContain('collector.example.com');
        expect(everythingTracked()).not.toContain('9c65e7f3');
    });

    test('a request handed over from the search is not tracked either', () => {
        open(EXAMPLE_REQUEST);
        act(() => { jest.advanceTimersByTime(5000); });
        expect(tracking.trackRoutePageView).toHaveBeenCalledTimes(1);
        expect(everythingTracked()).not.toContain('collector.example.com');
    });

    test('switching the theme updates the context', () => {
        open();
        fireEvent.click(screen.getByRole('button', { name: /Switch to light mode/ }));
        expect(tracking.updateCheatsheetContext).toHaveBeenLastCalledWith({ theme: 'light' });
    });
});
