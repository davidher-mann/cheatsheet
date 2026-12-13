import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter, Route } from 'react-router-dom';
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
        search('column:zzz');
        expect(status()).toMatch(/parameters in/);
        expect(screen.queryByText(/No parameters match/)).not.toBeInTheDocument();
        act(() => { jest.advanceTimersByTime(300); });
        expect(screen.getByText(/No parameters match/)).toBeInTheDocument();
    });

    test('a partly typed operator waits too', () => {
        search('colum');
        expect(status()).toMatch(/parameters in/);
        act(() => { jest.advanceTimersByTime(300); });
        // The panel offers "column:", so no "0 of 60 match" for the half-typed operator.
        expect(status()).toBe('Keep typing or pick a suggestion');
    });

    test('a value picked from the suggestions filters at once', () => {
        search('parameter:dt');
        const input = screen.getByRole('combobox', { name: 'Search parameters' });
        fireEvent.keyDown(input, { key: 'Tab' });
        expect(status()).toMatch(/1 of \d+ parameters match “parameter:dtm”/);
    });

    test('"No parameters match" waits while the search panel offers a way to finish the search', () => {
        search('column:con');
        act(() => { jest.advanceTimersByTime(300); });
        expect(screen.queryByText(/No parameters match/)).not.toBeInTheDocument();
        expect(status()).toBe('Keep typing or pick a suggestion');
        const input = screen.getByRole('combobox', { name: 'Search parameters' });
        fireEvent.keyDown(input, { key: 'Escape' });
        expect(screen.getByText(/No parameters match/)).toBeInTheDocument();
        expect(status()).toMatch(/0 of \d+ parameters match “column:con”/);
    });

    test('a column template waits for the rest of the name instead of showing "No parameters match"', () => {
        search('column:contexts_com');
        act(() => { jest.advanceTimersByTime(300); });
        expect(screen.queryByText(/No parameters match/)).not.toBeInTheDocument();
        expect(status()).toBe('Keep typing or pick a suggestion');
    });

    test('a bare operator keeps the collapsed overview', () => {
        search('parameter:');
        act(() => { jest.advanceTimersByTime(300); });
        expect(status()).toMatch(/^\d+ parameters in \d+ categories/);
        expect(document.querySelectorAll('[id^="panel-"]').length).toBeGreaterThan(0);
        expect(document.querySelectorAll('[id^="panel-"]:not([hidden])')).toHaveLength(0);
    });

    test('"No parameters match" shows when the panel has nothing to offer', () => {
        search('parameter:zzz');
        act(() => { jest.advanceTimersByTime(300); });
        expect(screen.getByText(/No parameters match/)).toBeInTheDocument();
    });
});

describe('Home search in the URL', () => {
    let url = '';
    let action = '';
    let state: unknown;
    let push: (path: string) => void = () => {};

    beforeEach(() => {
        jest.useFakeTimers();
        window.matchMedia = jest.fn().mockReturnValue({ matches: false }) as any;
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    const open = (entry: string) => render(
        <MemoryRouter initialEntries={[entry]}>
            <Home />
            <Route render={({ location, history }) => {
                url = location.pathname + location.search + location.hash;
                action = history.action;
                state = location.state;
                push = history.push;
                return null;
            }} />
        </MemoryRouter>
    );
    const field = () => screen.getByRole('combobox', { name: 'Search parameters' }) as HTMLInputElement;

    test('?q= fills the search and filters at once, even for short text', () => {
        open('/?q=dtm');
        expect(field().value).toBe('dtm');
        expect(status()).toMatch(/parameters match “dtm”/);
    });

    test('?q= takes operator searches', () => {
        open('/?q=parameter%3Adtm');
        expect(status()).toMatch(/1 of \d+ parameters match “parameter:dtm”/);
    });

    test('an empty ?q= is the overview', () => {
        open('/?q=');
        expect(status()).toMatch(/^\d+ parameters in \d+ categories/);
    });

    test('a blank ?q= is the overview too', () => {
        open('/?q=%20%20');
        expect(field().value).toBe('');
        expect(status()).toMatch(/^\d+ parameters in \d+ categories/);
    });

    test('the URL is replaced, not pushed, and other parameters and the hash are kept', () => {
        open('/?ref=x#top');
        fireEvent.change(field(), { target: { value: 'timestamp' } });
        expect(url).toBe('/?ref=x&q=timestamp#top');
        expect(action).toBe('REPLACE');
        fireEvent.change(field(), { target: { value: '' } });
        expect(url).toBe('/?ref=x#top');
    });

    test('a URL change from elsewhere (the header logo, Back) sets the search', () => {
        open('/?q=timestamp');
        act(() => { push('/'); });
        expect(field().value).toBe('');
        expect(status()).toMatch(/^\d+ parameters in \d+ categories/);
        act(() => { push('/?q=dtm'); });
        expect(field().value).toBe('dtm');
        expect(status()).toMatch(/parameters match “dtm”/);
    });

    test('a search is written to the URL, with a readable colon', () => {
        open('/');
        fireEvent.change(field(), { target: { value: 'column:page_url' } });
        // The URL follows the search, not each keystroke: it waits for the typing pause too.
        expect(url).toBe('/');
        act(() => { jest.advanceTimersByTime(300); });
        expect(url).toBe('/?q=column:page_url');
    });

    test('clearing the search removes ?q=', () => {
        open('/?q=timestamp');
        expect(url).toBe('/?q=timestamp');
        fireEvent.change(field(), { target: { value: '' } });
        expect(url).toBe('/');
    });

    // A request is never written to the URL: the page loads GTM, and payloads carry user IDs.
    const REQUEST = 'https://collector.example.com/i?e=pv&url=https%3A%2F%2Fwww.example.com%2F&aid=web&p=web&tv=js-4.1.0&duid=85094061-f702-4b62-a46d-20f7226b4741';

    test('a pasted collector URL shows the decode hint and stays out of the URL', () => {
        open('/');
        fireEvent.change(field(), { target: { value: REQUEST } });
        act(() => { jest.advanceTimersByTime(1000); });
        expect(screen.getByText('This looks like a tracker request.')).toBeInTheDocument();
        expect(screen.queryByText(/No parameters match/)).not.toBeInTheDocument();
        expect(url).toBe('/');
    });

    test('pasting a request over a search removes the search from the URL', () => {
        open('/?q=timestamp');
        fireEvent.change(field(), { target: { value: REQUEST } });
        expect(url).toBe('/');
        expect(screen.getByText('This looks like a tracker request.')).toBeInTheDocument();
    });

    test('a POST body shows the hint too', () => {
        open('/');
        fireEvent.change(field(), { target: { value: '{"schema":"iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4","data":[{"e":"pv"}]}' } });
        expect(screen.getByText('This looks like a tracker request.')).toBeInTheDocument();
        expect(url).toBe('/');
    });

    test('"Decode this request" opens /decode with the request in router state, not in the URL', () => {
        open('/');
        fireEvent.change(field(), { target: { value: REQUEST } });
        fireEvent.click(screen.getByRole('button', { name: /Decode this request/ }));
        expect(url).toBe('/decode');
        expect(action).toBe('PUSH');
        expect(state).toEqual({ input: REQUEST });
    });

    test('a request in ?q= (an old link) moves into the field and out of the URL', () => {
        open(`/?ref=x&q=${encodeURIComponent(REQUEST)}`);
        expect(field().value).toBe(REQUEST);
        expect(url).toBe('/?ref=x');
        expect(action).toBe('REPLACE');
        expect(screen.getByText('This looks like a tracker request.')).toBeInTheDocument();
    });

    test('a request reached by Back or Forward leaves the URL too', () => {
        open('/?q=timestamp');
        act(() => { push(`/?q=${encodeURIComponent(REQUEST)}`); });
        expect(field().value).toBe(REQUEST);
        expect(url).toBe('/');
    });

    test('a collector URL without e= stays out of the URL, and Enter opens /decode', () => {
        const noEvent = 'https://collector.example.com/i?aid=web&tv=js-4.1.0&duid=85094061-f702-4b62-a46d-20f7226b4741';
        open('/');
        fireEvent.change(field(), { target: { value: noEvent } });
        expect(url).toBe('/');
        expect(screen.getByText('This looks like a tracker request.')).toBeInTheDocument();
        fireEvent.keyDown(field(), { key: 'Enter' });
        expect(url).toBe('/decode');
        expect(state).toEqual({ input: noEvent });
    });

    test('clicking the header logo clears a pasted request on the home page', () => {
        open('/');
        fireEvent.change(field(), { target: { value: REQUEST } });
        expect(screen.getByText('This looks like a tracker request.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('link', { name: /home/i }));
        expect(field().value).toBe('');
        expect(screen.queryByText('This looks like a tracker request.')).not.toBeInTheDocument();
    });

    test('consumes a request stashed before GTM loaded', () => {
        (window as unknown as { __initialRequest?: string }).__initialRequest = REQUEST;
        open('/');
        expect(field().value).toBe(REQUEST);
        expect(url).toBe('/');
        expect((window as unknown as { __initialRequest?: string }).__initialRequest).toBeUndefined();
        expect(screen.getByText('This looks like a tracker request.')).toBeInTheDocument();
    });
});
