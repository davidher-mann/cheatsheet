import React from 'react';
import { render, screen, fireEvent, act, within } from '@testing-library/react';
import { MemoryRouter, Route } from 'react-router-dom';
import Decode, { EXAMPLE_REQUEST, clearSchemaCache, highlightJson, igluCentral } from './decode';

// use-bus ships as an ES module that Jest doesn't transform (jest.mock is hoisted above the imports).
jest.mock('use-bus', () => ({ __esModule: true, default: () => {}, dispatch: () => {} }));

const POST_BODY = JSON.stringify({
    schema: 'iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4',
    data: [
        { e: 'pv', eid: '606adff6-9ccc-41f4-8807-db8fdb600df8', aid: 'web', p: 'web', tv: 'js-4.1.0', url: 'https://www.example.com/' },
        {
            e: 'ue', eid: '2d9e3b8a-5c41-4f7e-b0a6-8f1c2e3d4b5a', aid: 'web', p: 'web', tv: 'js-4.1.0',
            ue_pr: JSON.stringify({
                schema: 'iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0',
                data: { schema: 'iglu:com.snowplowanalytics.snowplow/link_click/jsonschema/1-0-1', data: { targetUrl: 'https://snowplow.io' } },
            }),
        },
    ],
});

let url = '';
let state: unknown;

const open = (input?: string) => render(
    <MemoryRouter initialEntries={[{ pathname: '/decode', state: input === undefined ? undefined : { input } }]}>
        <Route exact path="/decode"><Decode /></Route>
        <Route render={({ location }) => {
            url = location.pathname + location.search;
            state = location.state;
            return null;
        }} />
    </MemoryRouter>
);

const textarea = () => screen.getByLabelText('Tracker request') as HTMLTextAreaElement;
const events = () => screen.queryAllByRole('region', { name: /^Event \d+$/ });

describe('igluCentral', () => {
    test('gives the GitHub address for a well-formed Iglu URI of an Iglu Central vendor, and nothing else', () => {
        expect(igluCentral('iglu:com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0')).toEqual({
            name: 'web_page',
            version: '1-0-0',
            raw: 'https://raw.githubusercontent.com/snowplow/iglu-central/refs/heads/master/schemas/com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0',
        });
        ['', 'not a schema', 'iglu:com.snowplowanalytics.snowplow/x/jsonschema/1-0',
            'iglu:com.snowplowanalytics.snowplow/x y/jsonschema/1-0-0',
            'iglu:com.snowplowanalytics.snowplow/x/jsonschema/1-0-0&evil=1', 'javascript:alert(1)',
            // Dot segments would walk out of the vendor's folder.
            'iglu:com.snowplowanalytics.snowplow/../jsonschema/1-0-0', 'iglu:com.snowplowanalytics.snowplow/./jsonschema/1-0-0',
            // A private vendor: its schema names never leave the page.
            'iglu:ch.digitecgalaxus/user/jsonschema/2-1-0']
            .forEach(schema => expect([schema, igluCentral(schema)]).toEqual([schema, undefined]));
    });
});

describe('Show schema', () => {
    const entity = (schema: string) => `e=pv&eid=1&aid=a&p=web&tv=1&co=${encodeURIComponent(JSON.stringify({
        schema: 'iglu:com.snowplowanalytics.snowplow/contexts/jsonschema/1-0-0',
        data: [{ schema, data: { id: 'x' } }],
    }))}`;
    const fetchMock = jest.fn();

    beforeEach(() => {
        jest.useFakeTimers();
        window.matchMedia = jest.fn().mockReturnValue({ matches: false }) as any;
        clearSchemaCache();
        fetchMock.mockReset();
        (global as any).fetch = fetchMock;
    });

    afterEach(() => {
        jest.useRealTimers();
        delete (global as any).fetch;
    });

    const openDecode = (input: string) => render(
        <MemoryRouter initialEntries={[{ pathname: '/decode', state: { input } }]}>
            <Route exact path="/decode"><Decode /></Route>
        </MemoryRouter>
    );

    test('fetches the schema from Iglu Central on GitHub only on a click, without cookies or referrer', async () => {
        fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '{"description":"Schema for a web page context","type":"object"}' });
        openDecode(entity('iglu:com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0'));
        expect(fetchMock).not.toHaveBeenCalled();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Show schema' })); });
        expect(fetchMock).toHaveBeenCalledTimes(1);
        expect(fetchMock).toHaveBeenCalledWith(
            'https://raw.githubusercontent.com/snowplow/iglu-central/refs/heads/master/schemas/com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0',
            { credentials: 'omit', referrerPolicy: 'no-referrer' },
        );
        const panel = screen.getByRole('region', { name: 'JSON Schema from Iglu Central' });
        expect(within(panel).getByRole('heading', { name: 'JSON Schema' })).toBeInTheDocument();
        expect(within(panel).getByText('web_page 1-0-0')).toBeInTheDocument();
        // The schema's description in the header, and in the JSON.
        expect(within(panel).getByText('Schema for a web page context')).toBeInTheDocument();
        expect(within(panel).getByText('"Schema for a web page context"')).toBeInTheDocument();
        // Hidden and shown again: no second request.
        fireEvent.click(screen.getByRole('button', { name: 'Hide schema' }));
        expect(screen.queryByRole('region', { name: 'JSON Schema from Iglu Central' })).not.toBeInTheDocument();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Show schema' })); });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    test('says when a version is not in Iglu Central, or when loading fails, and retries on click', async () => {
        fetchMock.mockResolvedValueOnce({ ok: false, status: 404, text: async () => '404: Not Found' });
        const { unmount } = openDecode(entity('iglu:com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0'));
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Show schema' })); });
        expect(screen.getByText('This version is not in Iglu Central.')).toBeInTheDocument();
        unmount();

        clearSchemaCache();
        fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        fetchMock.mockResolvedValueOnce({ ok: false, status: 500, text: async () => 'Server Error' });
        fetchMock.mockResolvedValueOnce({ ok: true, status: 200, text: async () => '{"description":"Recovered schema"}' });
        openDecode(entity('iglu:com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0'));
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Show schema' })); });
        expect(screen.getByText(/Could not load the schema/)).toBeInTheDocument();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
        expect(screen.getByText(/Could not load the schema/)).toBeInTheDocument();
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })); });
        expect(screen.getByText('Recovered schema')).toBeInTheDocument();
        expect(fetchMock).toHaveBeenCalledTimes(4);
    });

    test('drops a late schema response if the component unmounts while loading', async () => {
        let resolveFetch!: (value: unknown) => void;
        fetchMock.mockReturnValueOnce(new Promise(resolve => { resolveFetch = resolve; }));
        const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
        const { unmount } = openDecode(entity('iglu:com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0'));
        fireEvent.click(screen.getByRole('button', { name: 'Show schema' }));
        expect(screen.getByText(/Loading the schema/)).toBeInTheDocument();
        unmount();
        await act(async () => {
            resolveFetch({ ok: true, status: 200, text: async () => '{"description":"Late"}' });
        });
        expect(errorSpy).not.toHaveBeenCalled();
        errorSpy.mockRestore();
    });

    test('works for a self-describing event and copies JSON data and schema via Copy buttons', async () => {
        const writeText = jest.fn().mockResolvedValue(undefined);
        Object.assign(navigator, { clipboard: { writeText } });
        fetchMock.mockResolvedValueOnce({ ok: true, status: 200, text: async () => '{"description":"Link click","type":"object"}' });
        openDecode(POST_BODY);
        const ueCard = events()[1];
        await act(async () => { fireEvent.click(within(ueCard).getByRole('button', { name: 'Copy JSON data' })); });
        expect(writeText).toHaveBeenLastCalledWith('{\n  "targetUrl": "https://snowplow.io"\n}');
        await act(async () => { fireEvent.click(within(ueCard).getByRole('button', { name: 'Show schema' })); });
        await act(async () => { fireEvent.click(within(ueCard).getByRole('button', { name: 'Copy JSON Schema' })); });
        expect(writeText).toHaveBeenLastCalledWith('{\n  "description": "Link click",\n  "type": "object"\n}');
    });

    test('starts closed again when the input changes to another schema', async () => {
        fetchMock.mockResolvedValue({ ok: true, status: 200, text: async () => '{"description":"First schema"}' });
        openDecode(entity('iglu:com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0'));
        await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Show schema' })); });
        expect(screen.getByText('First schema')).toBeInTheDocument();
        fireEvent.change(textarea(), { target: { value: entity('iglu:com.snowplowanalytics.snowplow/client_session/jsonschema/1-0-2') } });
        act(() => { jest.advanceTimersByTime(300); });
        expect(screen.getByText('iglu:com.snowplowanalytics.snowplow/client_session/jsonschema/1-0-2')).toBeInTheDocument();
        expect(screen.queryByText('First schema')).not.toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Show schema' })).toHaveAttribute('aria-expanded', 'false');
    });

    test('offers no "Show schema" for a private vendor', () => {
        openDecode(entity('iglu:ch.digitecgalaxus/user/jsonschema/2-1-0'));
        expect(screen.getByText('iglu:ch.digitecgalaxus/user/jsonschema/2-1-0')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Show schema' })).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: /Iglu Central/ })).not.toBeInTheDocument();
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('highlightJson', () => {
    const json = JSON.stringify({ a: 'x: "y"', n: -1.5e3, ok: true, none: null, list: [1, 'two'], 'k\\"ey': 'v' }, null, 2);
    const tokens = () => {
        const { container } = render(<pre>{highlightJson(json)}</pre>);
        return Array.from(container.querySelectorAll('span')).map(span => [span.className.split(' ')[0], span.textContent]);
    };

    test('keeps the text exactly as it was', () => {
        const { container } = render(<pre>{highlightJson(json)}</pre>);
        expect(container.textContent).toBe(json);
    });

    test('tells keys, strings and literals apart, also with quotes and colons inside strings', () => {
        const t = tokens();
        expect(t).toContainEqual(['text-primary-700', '"a"']);
        expect(t).toContainEqual(['text-gray-900', '"x: \\"y\\""']);
        expect(t).toContainEqual(['text-sky-700', '-1500']);
        expect(t).toContainEqual(['text-sky-700', 'true']);
        expect(t).toContainEqual(['text-sky-700', 'null']);
        expect(t).toContainEqual(['text-sky-700', '1']);
        expect(t).toContainEqual(['text-gray-900', '"two"']);
        expect(t).toContainEqual(['text-primary-700', '"k\\\\\\"ey"']);
    });
});

describe('Decode page', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        window.matchMedia = jest.fn().mockReturnValue({ matches: false }) as any;
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test('decodes a request handed over from the search at once', () => {
        open(EXAMPLE_REQUEST);
        expect(textarea().value).toBe(EXAMPLE_REQUEST);
        expect(events()).toHaveLength(1);
        const event = events()[0];
        expect(within(event).getByRole('heading', { level: 2 })).toHaveTextContent('pv → page_view');
        // The URL-decoded value, with the value as sent beneath it.
        expect(within(event).getByText('https://www.example.com/pricing?plan=pro')).toBeInTheDocument();
        expect(within(event).getByText('https%3A%2F%2Fwww.example.com%2Fpricing%3Fplan%3Dpro')).toBeInTheDocument();
        expect(within(event).getByText('page_url')).toBeInTheDocument();
        expect(within(event).getByText('2024-12-12T08:00:00.000Z')).toBeInTheDocument();
        expect(within(event).getByText('Entities (1)')).toBeInTheDocument();
        // A public schema offers "Show schema" and no link out.
        expect(within(event).getByRole('button', { name: 'Show schema' })).toBeInTheDocument();
        expect(within(event).queryByRole('link', { name: /Iglu Central/ })).not.toBeInTheDocument();
        expect(within(event).getByText('contexts_com_snowplowanalytics_snowplow_client_side_bot_detection_1')).toBeInTheDocument();
        // Only the current column name: BigQuery Loader 1.x's full-version name (…_1_0_0) is not shown.
        expect(within(event).queryByText('contexts_com_snowplowanalytics_snowplow_client_side_bot_detection_1_0_0')).not.toBeInTheDocument();
        expect(screen.getByText(/1 event · GET query string/)).toBeInTheDocument();
    });

    test('links each known parameter to the cheat sheet', () => {
        open(EXAMPLE_REQUEST);
        expect(screen.getByRole('link', { name: 'tna' })).toHaveAttribute('href', '/?q=parameter:tna');
        expect(screen.getByRole('link', { name: 'url' })).toHaveAttribute('href', '/?q=parameter:url');
    });

    test('decodes after a typing pause, and shows each event of a POST batch', () => {
        open();
        expect(events()).toHaveLength(0);
        fireEvent.change(textarea(), { target: { value: POST_BODY } });
        expect(events()).toHaveLength(0);
        act(() => { jest.advanceTimersByTime(300); });
        expect(events()).toHaveLength(2);
        expect(screen.getByText(/2 events · POST body \(payload_data\)/)).toBeInTheDocument();
        expect(within(events()[0]).getByRole('heading', { level: 2 })).toHaveTextContent('Event 1 of 2 · pv → page_view');
        expect(within(events()[1]).getByRole('heading', { level: 2 })).toHaveTextContent('Event 2 of 2 · ue → unstruct');
        expect(within(events()[1]).getByText('Self-describing event')).toBeInTheDocument();
        expect(within(events()[1]).getByText('unstruct_event_com_snowplowanalytics_snowplow_link_click_1')).toBeInTheDocument();
    });

    test('says calmly when the input is no request', () => {
        open('hello world');
        expect(events()).toHaveLength(0);
        expect(screen.getByText(/Input is neither a query string/)).toBeInTheDocument();
        fireEvent.change(textarea(), { target: { value: '{"e": "pv"' } });
        act(() => { jest.advanceTimersByTime(300); });
        expect(screen.getByText(/Input starts like JSON but is not valid JSON/)).toBeInTheDocument();
    });

    test('shows the warnings: unknown and missing required parameters', () => {
        open('e=se&se_ca=shop&foo=1&tv=js-4.1.0');
        const event = events()[0];
        expect(within(event).getByText(/^foo is not in the cheat sheet/)).toBeInTheDocument();
        expect(within(event).getByText('Not in the cheat sheet')).toBeInTheDocument();
        expect(within(event).queryByRole('link', { name: 'foo' })).not.toBeInTheDocument();
        expect(within(event).getByText('Missing required parameter eid (Event ID).')).toBeInTheDocument();
        expect(within(event).getByText('Missing required parameter se_ac (Event action) for e=se.')).toBeInTheDocument();
    });

    test('"Try an example" and "Clear" fill and empty the field, and leave router state behind', () => {
        open('e=pv&tv=1');
        fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
        expect(textarea().value).toBe('');
        expect(events()).toHaveLength(0);
        expect(state).toBeUndefined();
        fireEvent.click(screen.getByRole('button', { name: 'Try an example' }));
        expect(textarea().value).toBe(EXAMPLE_REQUEST);
        expect(events()).toHaveLength(1);
        expect(url).toBe('/decode');
    });

    test('sets the page title and canonical URL, and restores them when leaving', () => {
        document.title = 'Cheat sheet';
        const canonical = document.createElement('link');
        canonical.rel = 'canonical';
        canonical.href = 'https://example.com/';
        document.head.appendChild(canonical);
        try {
            const { unmount } = open();
            expect(document.title).toBe('Decode a tracker request · Tracker Protocol cheat sheet');
            expect(canonical.getAttribute('href')).toBe('https://example.com/decode');
            unmount();
            expect(document.title).toBe('Cheat sheet');
            expect(canonical.getAttribute('href')).toBe('https://example.com/');
        } finally {
            canonical.remove();
        }
    });

    test('the header search stays on /decode while typing and opens the cheat sheet on Enter or suggestion pick', () => {
        open(EXAMPLE_REQUEST);
        const search = screen.getByRole('combobox', { name: 'Search parameters' });
        // Typing (even prefixes that match an exact parameter like parameter:p, or plain text) never jumps away.
        ['pa', 'par', 'parameter:', 'parameter:p', 'column:con', 'column:page_url'].forEach(typed => {
            fireEvent.change(search, { target: { value: typed } });
            act(() => { jest.advanceTimersByTime(1000); });
            expect(url).toBe('/decode');
        });
        // Clicking into the decoder does not trigger navigation either.
        fireEvent.blur(search);
        act(() => { jest.advanceTimersByTime(1000); });
        expect(url).toBe('/decode');
        // Pressing Enter submits the search.
        act(() => { search.focus(); });
        fireEvent.keyDown(search, { key: 'Enter' });
        expect(url).toBe('/?q=column:page_url');
    });

    test('Enter submits a zero-match operator query and a spaced plain search from the header', () => {
        const first = open();
        const search1 = screen.getByRole('combobox', { name: 'Search parameters' });
        fireEvent.change(search1, { target: { value: 'column:unknown_col' } });
        fireEvent.keyDown(search1, { key: 'Enter' });
        expect(url).toBe('/?q=column:unknown_col');
        first.unmount();

        open();
        const search2 = screen.getByRole('combobox', { name: 'Search parameters' });
        fireEvent.change(search2, { target: { value: 'par ' } });
        fireEvent.keyDown(search2, { key: 'Enter' });
        expect(url).toBe('/?q=par');
    });

    test('Enter on a text that could become an operator searches it at once', () => {
        open();
        const search = screen.getByRole('combobox', { name: 'Search parameters' });
        act(() => { search.focus(); });
        fireEvent.change(search, { target: { value: 'par' } });
        fireEvent.keyDown(search, { key: 'Enter' });
        expect(url).toBe('/?q=par');
    });

    test('wide screens focus the decoder field, not the header search', () => {
        window.matchMedia = jest.fn().mockReturnValue({ matches: true }) as any;
        open();
        expect(document.activeElement).toBe(textarea());
    });

    test('a broken JSON body pasted into the header search is decoded here, not searched', () => {
        open();
        fireEvent.change(screen.getByRole('combobox', { name: 'Search parameters' }), { target: { value: '{"schema": "iglu:…/payload_data/jsonschema/1-0-4", "data": [{"e": "pv", "duid": "85' } });
        act(() => { jest.advanceTimersByTime(1000); });
        expect(url).toBe('/decode');
        expect(screen.getByText(/Input starts like JSON but is not valid JSON/)).toBeInTheDocument();
    });

    test('consumes a handed-over request and immediately drops it from router state', () => {
        open(EXAMPLE_REQUEST);
        expect(textarea().value).toBe(EXAMPLE_REQUEST);
        expect(events()).toHaveLength(1);
        expect(state).toBeUndefined();
        expect(url).toBe('/decode');
    });

    test('does not show fake pointers or split malformed numeric JSON as dimensions', () => {
        open('e=ue&ue_pr=see%20self_describing_event&co=%7B%22a%22%3A1%2C%22b%22%3A2%7D&page=see%20entities&eid=1&aid=a&p=web&tv=1');
        expect(screen.getByText('see self_describing_event')).toBeInTheDocument();
        expect(screen.getByText('{"a":1,"b":2}')).toBeInTheDocument();
        expect(screen.getByText('see entities')).toBeInTheDocument();
        expect(screen.queryByText(/Self-describing event, below/)).not.toBeInTheDocument();
        expect(screen.queryByText(/Entities, below/)).not.toBeInTheDocument();
    });

    test('does not duplicate identical decoded and raw values in POST events', () => {
        open(JSON.stringify({ e: 'pv', co: '{}', eid: '1', aid: 'a', p: 'web', tv: '1' }));
        expect(screen.getAllByText('{}')).toHaveLength(1);
    });

    test('an empty entity list says so instead of pointing at a missing section', () => {
        open(`e=pv&co=${encodeURIComponent('{"schema":"iglu:com.snowplowanalytics.snowplow/contexts/jsonschema/1-0-0","data":[]}')}&eid=1&aid=a&p=web&tv=1`);
        expect(screen.getByText('No entities')).toBeInTheDocument();
        expect(screen.queryByText(/Entities, below/)).not.toBeInTheDocument();
    });

    test('a request pasted into the header search is decoded here, not searched', () => {
        open();
        const search = screen.getByRole('combobox', { name: 'Search parameters' }) as HTMLInputElement;
        // A paste lands in a focused field.
        act(() => { search.focus(); });
        fireEvent.change(search, { target: { value: EXAMPLE_REQUEST } });
        act(() => { jest.advanceTimersByTime(1000); });
        expect(url).toBe('/decode');
        expect(search.value).toBe('');
        expect(document.activeElement).toBe(textarea());
        expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
        expect(textarea().value).toBe(EXAMPLE_REQUEST);
        expect(events()).toHaveLength(1);
    });

    test('copies a value on click', async () => {
        const writeText = jest.fn().mockResolvedValue(undefined);
        Object.assign(navigator, { clipboard: { writeText } });
        open(EXAMPLE_REQUEST);
        await act(async () => { fireEvent.click(screen.getByText('https://www.example.com/pricing?plan=pro')); });
        expect(writeText).toHaveBeenCalledWith('https://www.example.com/pricing?plan=pro');
        expect(screen.getByRole('alert')).toHaveTextContent('Copied "https://www.example.com/pricing?plan=pro" to clipboard');
    });
});
