import { webcrypto } from 'crypto';
import { disableActivityTracking, flushBuffer, setReferrerUrl } from '@snowplow/browser-tracker';
import {
    fireLabEvent,
    initSnowplow,
    trackCheatsheetSearch,
    trackRoutePageView,
    updateCheatsheetContext,
} from './snowplow';
import { clearCapturedEvents, getCapturedEvents } from './eventLog';
import { IGLU_SCHEMAS } from './schemas';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface SentRequest {
    url: string;
    headers: Headers;
    events: Array<Record<string, string>>;
}

describe('Real @snowplow/browser-tracker runtime integration', () => {
    const originalFetch = global.fetch;
    const originalReferrer = Object.getOwnPropertyDescriptor(Document.prototype, 'referrer');
    const originalCrypto = Object.getOwnPropertyDescriptor(window, 'crypto');

    beforeEach(() => {
        if (!window.crypto || typeof window.crypto.getRandomValues !== 'function') {
            Object.defineProperty(window, 'crypto', {
                configurable: true,
                value: webcrypto,
            });
        }
    });

    afterEach(() => {
        disableActivityTracking(['spCheatsheet']);
        global.fetch = originalFetch;
        if (originalReferrer) {
            Object.defineProperty(document, 'referrer', originalReferrer);
        }
        if (originalCrypto) {
            Object.defineProperty(window, 'crypto', originalCrypto);
        }
        window.history.replaceState({}, '', '/');
        clearCapturedEvents();
        window.localStorage.clear();
    });

    test('emits cookieless payloads with SP-Anonymous, stable in-memory sid, and stripped url/refr query strings', async () => {
        const sent: SentRequest[] = [];
        global.fetch = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === 'string'
                ? input
                : input instanceof URL
                    ? input.toString()
                    : input.url;
            const rawHeaders = init?.headers ?? (input instanceof Request ? input.headers : undefined);
            const headers = new Headers(rawHeaders);
            const bodyText = typeof init?.body === 'string'
                ? init.body
                : input instanceof Request
                    ? await input.clone().text()
                    : '';
            const parsed = bodyText ? JSON.parse(bodyText) : {};
            sent.push({
                url,
                headers,
                events: Array.isArray(parsed.data) ? parsed.data : [],
            });
            return new Response(JSON.stringify({ accepted: 1, quarantined: 0 }), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
            });
        }) as unknown as typeof fetch;

        // Simulate landing from an external link with a query string and a search in ?q=.
        Object.defineProperty(document, 'referrer', {
            configurable: true,
            get: () => 'https://referrer.example/path?token=secret-ref#frag',
        });
        window.history.replaceState({}, '', '/?q=jane@example.com#section');
        window.localStorage.clear();

        initSnowplow({ allowInTest: true });
        updateCheatsheetContext({
            view: 'cheatsheet',
            theme: 'dark',
            active_filter_length: 0,
            visible_parameter_count: 60,
        });
        trackRoutePageView('cheatsheet', 'Snowplow Tracker Protocol Cheat Sheet');
        trackCheatsheetSearch('ue_px', 1, 1);

        // Simulate SPA navigation from /?q=... to /decode: tracker turns previous URL into refr.
        window.history.pushState({}, '', '/decode');
        trackRoutePageView('decode', 'Decode a tracker request');

        // Edge case: a query-only referrer strips to "" and must be deleted rather than left raw.
        setReferrerUrl('?secret=only-query', ['spCheatsheet']);
        window.history.pushState({}, '', '/usage');
        trackRoutePageView('usage', 'Usage');
        flushBuffer({}, ['spCheatsheet']);

        await fireLabEvent('valid');

        // Give async emitter queue microtasks a chance to flush all fetch calls.
        await new Promise((resolve) => setTimeout(resolve, 20));

        // 1. Completely cookieless and storage-free.
        expect(document.cookie).toBe('');
        expect(window.localStorage.length).toBe(0);

        // 2. All outgoing POSTs go to /t/v2 with SP-Anonymous: *.
        const allEvents = sent.flatMap((req) => req.events);
        expect(sent.length).toBeGreaterThanOrEqual(2);
        for (const req of sent) {
            expect(req.url).toContain('/t/v2');
            expect(req.headers.get('SP-Anonymous')).toBe('*');
        }
        expect(allEvents.length).toBe(5);

        // 3. Stable in-memory UUID `sid` across pv, ue, subsequent pvs, and lab event; no `duid`.
        const sids = allEvents.map((ev) => ev.sid);
        expect(sids[0]).toMatch(UUID_REGEX);
        expect(new Set(sids).size).toBe(1);
        for (const ev of allEvents) {
            expect(ev.duid).toBeUndefined();
        }

        // 4. Query strings and fragments are stripped from BOTH `url` and `refr` on every event.
        for (const ev of allEvents) {
            if (ev.url) {
                expect(ev.url).not.toMatch(/[?#]/);
                expect(ev.url).not.toContain('jane@example.com');
            }
            if (ev.refr) {
                expect(ev.refr).not.toMatch(/[?#]/);
                expect(ev.refr).not.toContain('secret-ref');
                expect(ev.refr).not.toContain('only-query');
                expect(ev.refr).not.toContain('jane@example.com');
            }
        }
        // First page view had external referrer stripped to origin + path.
        const homePv = allEvents.find((ev) => ev.e === 'pv' && ev.url === 'http://localhost/');
        const decodePv = allEvents.find((ev) => ev.e === 'pv' && ev.url === 'http://localhost/decode');
        const usagePv = allEvents.find((ev) => ev.e === 'pv' && ev.url === 'http://localhost/usage');
        expect(homePv).toBeDefined();
        expect(homePv?.refr).toBe('https://referrer.example/path');
        // Second page view (/decode) had the previous SPA URL's ?q= stripped from refr.
        expect(decodePv).toBeDefined();
        expect(decodePv?.refr).toBe('http://localhost/');
        // Query-only referrer was removed completely.
        expect(usagePv).toBeDefined();
        expect(usagePv?.refr).toBeUndefined();

        // 5. Global cheatsheet_context and web_page entities are captured in the local inspector.
        const captured = getCapturedEvents();
        expect(captured.length).toBe(5);
        const searchCaptured = captured.find((ev) => ev.eventName === 'cheatsheet_search');
        expect(searchCaptured).toBeDefined();
        expect(searchCaptured?.decodedContexts.some((c) => c.schema === IGLU_SCHEMAS.cheatsheetContext)).toBe(true);
        expect(
            searchCaptured?.decodedContexts.some(
                (c) => c.schema === 'iglu:com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0'
            )
        ).toBe(true);
    });
});
