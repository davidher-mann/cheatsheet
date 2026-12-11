import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Home from './home';

// use-bus ships as an ES module that Jest doesn't transform (jest.mock is hoisted above the imports).
jest.mock('use-bus', () => ({ __esModule: true, default: () => {}, dispatch: () => {} }));

const status = () => document.querySelector('[aria-live="polite"]')?.textContent;

describe('Home search debounce', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        window.matchMedia = jest.fn().mockReturnValue({ matches: false }) as any;
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    const search = (text: string) => {
        render(<MemoryRouter><Home /></MemoryRouter>);
        fireEvent.change(screen.getByRole('combobox', { name: 'Search parameters' }), { target: { value: text } });
    };

    test('long plain text filters at once', () => {
        search('timestamp');
        expect(status()).toMatch(/of \d+ parameters match “timestamp”/);
    });

    test('short text waits for a typing pause', () => {
        search('dtm');
        expect(status()).toMatch(/parameters in/);
        act(() => { jest.advanceTimersByTime(300); });
        expect(status()).toMatch(/parameters match “dtm”/);
    });

    test('an operator query waits too, so a partial value does not flash "No parameters match"', () => {
        search('column:pag');
        expect(status()).toMatch(/parameters in/);
        expect(screen.queryByText(/No parameters match/)).not.toBeInTheDocument();
        act(() => { jest.advanceTimersByTime(300); });
        expect(screen.getByText(/No parameters match/)).toBeInTheDocument();
    });

    test('a partly typed operator waits too', () => {
        search('colum');
        expect(status()).toMatch(/parameters in/);
        act(() => { jest.advanceTimersByTime(300); });
        expect(status()).toMatch(/parameters match “colum”/);
    });

    test('a value picked from the suggestions filters at once', () => {
        search('parameter:dt');
        const input = screen.getByRole('combobox', { name: 'Search parameters' });
        fireEvent.keyDown(input, { key: 'Tab' });
        expect(status()).toMatch(/1 of \d+ parameters match “parameter:dtm”/);
    });
});
