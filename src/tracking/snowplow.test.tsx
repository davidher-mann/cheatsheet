import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import {
    getCheatsheetContextSnapshot,
    sanitizeSearchTerm,
    stripUrlQuery,
    trackRoutePageView,
    updateCheatsheetContext,
} from './snowplow';
import { clearCapturedEvents, getCapturedEvents, recordTP2Payload } from './eventLog';
import { IGLU_SCHEMAS } from './schemas';
import Usage, { buildLocalFallbackOverview } from '../views/usage';
import HorizontalBars from '../components/usage/HorizontalBars';
import PipelineLab from '../components/usage/PipelineLab';
import ProtocolInspector from '../components/usage/ProtocolInspector';
import TimelineChart from '../components/usage/TimelineChart';

function toBase64Url(obj: unknown): string {
    return Buffer.from(JSON.stringify(obj), 'utf8')
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/g, '');
}

describe('Snowplow tracking helpers & /usage UI components', () => {
    beforeEach(() => {
        clearCapturedEvents();
    });

    test('sanitizeSearchTerm lowercases, trims, truncates, and redacts PII-like strings including mid-query URLs', () => {
        expect(sanitizeSearchTerm('   UE_PX   ')).toBe('ue_px');
        expect(sanitizeSearchTerm('   ')).toBeNull();
        expect(sanitizeSearchTerm('alice@example.com')).toBe('[redacted]');
        expect(sanitizeSearchTerm('https://secret.example.com/token')).toBe('[redacted]');
        expect(sanitizeSearchTerm('lookup http://internal.corp/secret now')).toBe('[redacted]');
        expect(sanitizeSearchTerm('123456789012')).toBe('[redacted]');
        expect(sanitizeSearchTerm('a'.repeat(80))).toHaveLength(48);
    });

    test('stripUrlQuery cuts query string and fragment, and leaves other URLs alone', () => {
        expect(stripUrlQuery('https://site.example/?q=jane@mail.example')).toBe('https://site.example/');
        expect(stripUrlQuery('https://site.example/decode#top')).toBe('https://site.example/decode');
        expect(stripUrlQuery('https://site.example/usage')).toBe('https://site.example/usage');
        expect(stripUrlQuery('')).toBe('');
    });

    test('trackRoutePageView resets cheatsheet_context filter state on non-home routes', () => {
        updateCheatsheetContext({
            view: 'cheatsheet',
            active_filter_length: 12,
            visible_parameter_count: 5,
        });
        expect(getCheatsheetContextSnapshot().active_filter_length).toBe(12);
        expect(getCheatsheetContextSnapshot().visible_parameter_count).toBe(5);

        trackRoutePageView('usage', 'Usage');
        expect(getCheatsheetContextSnapshot().view).toBe('usage');
        expect(getCheatsheetContextSnapshot().active_filter_length).toBe(0);
        expect(getCheatsheetContextSnapshot().visible_parameter_count).toBe(0);

        updateCheatsheetContext({ active_filter_length: 7, visible_parameter_count: 3 });
        trackRoutePageView('not_found', '404');
        expect(getCheatsheetContextSnapshot().view).toBe('not_found');
        expect(getCheatsheetContextSnapshot().active_filter_length).toBe(0);
        expect(getCheatsheetContextSnapshot().visible_parameter_count).toBe(0);
    });

    test('recordTP2Payload decodes Base64URL ue_px self-describing events and cx entities', () => {
        const uePx = toBase64Url({
            schema: 'iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0',
            data: {
                schema: IGLU_SCHEMAS.cheatsheetSearch,
                data: {
                    search_term: 'eid',
                    query_length: 3,
                    result_count: 1,
                    matching_categories: 1,
                    is_zero_result: false,
                },
            },
        });
        const cx = toBase64Url({
            schema: 'iglu:com.snowplowanalytics.snowplow/contexts/jsonschema/1-0-0',
            data: [
                {
                    schema: IGLU_SCHEMAS.cheatsheetContext,
                    data: {
                        cheatsheet_version: '1.0.0',
                        theme: 'dark',
                        view: 'cheatsheet',
                        active_filter_length: 3,
                        visible_parameter_count: 1,
                    },
                },
            ],
        });

        const entry = recordTP2Payload({
            e: 'ue',
            eid: 'test-eid-1',
            ue_px: uePx,
            cx,
        });

        expect(entry.eventType).toBe('ue');
        expect(entry.eventName).toBe('cheatsheet_search');
        expect(entry.schemaUri).toBe(IGLU_SCHEMAS.cheatsheetSearch);
        expect(entry.decodedUnstruct?.data.search_term).toBe('eid');
        expect(entry.decodedContexts).toHaveLength(1);
        expect(entry.decodedContexts[0].schema).toBe(IGLU_SCHEMAS.cheatsheetContext);
        expect(getCapturedEvents()).toHaveLength(1);
    });

    test('buildLocalFallbackOverview counts attached cheatsheet_context and never counts offline invalid Lab events as good', () => {
        const cx = toBase64Url({
            schema: 'iglu:com.snowplowanalytics.snowplow/contexts/jsonschema/1-0-0',
            data: [
                {
                    schema: IGLU_SCHEMAS.cheatsheetContext,
                    data: {
                        cheatsheet_version: '1.0.0',
                        theme: 'dark',
                        view: 'usage',
                        active_filter_length: 0,
                        visible_parameter_count: 0,
                    },
                },
            ],
        });

        const validPv = recordTP2Payload({ e: 'pv', eid: 'pv-1', cx }, { source: 'tracker' });
        const offlineBadSchema = recordTP2Payload(
            {
                e: 'ue',
                eid: 'lab-bad-1',
                ue_px: toBase64Url({
                    schema: 'iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0',
                    data: {
                        schema: IGLU_SCHEMAS.parameterInteraction,
                        data: { action: 'not_a_valid_enum_value' },
                    },
                }),
                cx,
            },
            { source: 'lab', labKind: 'schema_violation', labStatus: 'offline', labDetail: 'offline' }
        );
        const offlineUnknownSchema = recordTP2Payload(
            {
                e: 'ue',
                eid: 'lab-bad-2',
                ue_px: toBase64Url({
                    schema: 'iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0',
                    data: {
                        schema: 'iglu:digital.hermann/nonexistent_event/jsonschema/9-9-9',
                        data: { example: 'x' },
                    },
                }),
                cx,
            },
            { source: 'lab', labKind: 'unknown_schema', labStatus: 'offline', labDetail: 'offline' }
        );

        const overview = buildLocalFallbackOverview([offlineUnknownSchema, offlineBadSchema, validPv], 30);

        expect(overview.pipeline.goodEvents).toBe(1);
        expect(overview.pipeline.badEvents).toBe(2);
        expect(overview.recentGood).toHaveLength(1);
        expect(overview.recentGood[0].event_id).toBe('pv-1');
        expect(overview.recentBad).toHaveLength(2);
        expect(overview.recentBad[0].failure_type).toContain('offline_preview');

        const ctxMetric = overview.schemaMetrics.find((m) => m.schemaUri === IGLU_SCHEMAS.cheatsheetContext);
        expect(ctxMetric?.goodCount).toBe(1);
    });

    test('buildLocalFallbackOverview handles Object.prototype property names without corrupting counts or bars', () => {
        const protoTerms = ['constructor', 'toString', 'valueOf', '__proto__'];
        const events = protoTerms.map((term, i) =>
            recordTP2Payload({
                e: 'ue',
                eid: `proto-search-${i}`,
                ue_px: toBase64Url({
                    schema: 'iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0',
                    data: {
                        schema: IGLU_SCHEMAS.cheatsheetSearch,
                        data: {
                            search_term: term,
                            query_length: term.length,
                            result_count: 0,
                            matching_categories: 0,
                            is_zero_result: true,
                        },
                    },
                }),
            })
        );

        const overview = buildLocalFallbackOverview(events, 30);

        expect(overview.topSearches).toHaveLength(protoTerms.length);
        expect(overview.zeroResultSearches).toHaveLength(protoTerms.length);
        for (const item of overview.topSearches) {
            expect(item.count).toBe(1);
            expect(Number.isFinite(item.avgResults)).toBe(true);
        }
        for (const item of overview.zeroResultSearches) {
            expect(item.count).toBe(1);
        }

        const { container } = render(
            <HorizontalBars
                title="Zero-Result Content Gaps"
                items={overview.zeroResultSearches.map((s) => ({ label: s.term, count: s.count }))}
                emptyText="None"
            />
        );
        const bars = Array.from(container.querySelectorAll<HTMLElement>('[style*="width"]'));
        expect(bars).toHaveLength(protoTerms.length);
        for (const bar of bars) {
            expect(bar.style.width).toBe('100%');
        }
    });

    test('PipelineLab handles live accepted, live quarantined, and offline events cleanly', async () => {
        const originalFetch = global.fetch;
        const onEventSent = jest.fn();

        global.fetch = jest.fn().mockResolvedValueOnce({
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({ accepted: 1, quarantined: 0 }),
        }).mockRejectedValueOnce(new Error('offline')) as unknown as typeof fetch;

        try {
            render(<PipelineLab onEventSent={onEventSent} />);

            fireEvent.click(screen.getByText(/1\. Fire Valid TP2 Event/i));
            expect(await screen.findByText(/Validated against Iglu/i)).toBeInTheDocument();
            expect(onEventSent).toHaveBeenCalledTimes(1);

            // A lab event is sent like the tracker's own: anonymised, and without the page's query string.
            const [, init] = (global.fetch as jest.Mock).mock.calls[0];
            expect(init.headers['SP-Anonymous']).toBe('*');
            const sent = JSON.parse(init.body).data[0];
            expect(sent.url).not.toMatch(/[?#]/);

            fireEvent.click(screen.getByText(/2\. Trigger Schema Violation/i));
            expect(await screen.findByText(/Edge collector not reachable/i)).toBeInTheDocument();
            expect(onEventSent).toHaveBeenCalledTimes(1);
            expect(getCapturedEvents()[0].labKind).toBe('schema_violation');
            expect(getCapturedEvents()[0].labStatus).toBe('offline');
        } finally {
            global.fetch = originalFetch;
        }
    });

    test('PipelineLab says so when the collector rate limits the lab event', async () => {
        const originalFetch = global.fetch;
        const onEventSent = jest.fn();
        global.fetch = jest.fn().mockResolvedValue({
            ok: false,
            status: 429,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({ accepted: 0, quarantined: 0, error: 'Too many requests' }),
        }) as unknown as typeof fetch;

        try {
            render(<PipelineLab onEventSent={onEventSent} />);
            fireEvent.click(screen.getByText(/1\. Fire Valid TP2 Event/i));
            expect(await screen.findByText(/rate limiting this browser/i)).toBeInTheDocument();
            expect(screen.queryByText(/Local dev server/i)).not.toBeInTheDocument();
            expect(onEventSent).not.toHaveBeenCalled();
        } finally {
            global.fetch = originalFetch;
        }
    });

    test('ProtocolInspector renders events, updates aria-pressed on selection, and clears log', () => {
        const ev1 = recordTP2Payload({ e: 'pv', eid: 'ev-1', url: 'https://cheatsheet.local/' });
        const ev2 = recordTP2Payload({ e: 'pp', eid: 'ev-2', url: 'https://cheatsheet.local/usage' });

        render(<ProtocolInspector events={[ev2, ev1]} />);

        const ppButton = screen.getByRole('button', { name: /e=pp/i });
        const pvButton = screen.getByRole('button', { name: /e=pv/i });

        expect(ppButton).toHaveAttribute('aria-pressed', 'true');
        expect(pvButton).toHaveAttribute('aria-pressed', 'false');

        fireEvent.click(pvButton);
        expect(pvButton).toHaveAttribute('aria-pressed', 'true');
        expect(ppButton).toHaveAttribute('aria-pressed', 'false');

        fireEvent.click(screen.getByRole('button', { name: /Clear Local Log/i }));
        expect(getCapturedEvents()).toHaveLength(0);
    });

    test('TimelineChart renders empty state and caps single-day bar width', () => {
        const { rerender, container } = render(<TimelineChart data={[]} />);
        expect(screen.getByText(/No daily events recorded/i)).toBeInTheDocument();

        rerender(
            <TimelineChart
                data={[
                    { date: '2026-12-13', good: 5, bad: 1, pageViews: 2, pagePings: 1, unstruct: 2 },
                ]}
            />
        );
        const rects = container.querySelectorAll('svg rect');
        expect(rects.length).toBe(4);
        rects.forEach((rect) => {
            expect(Number(rect.getAttribute('width'))).toBeLessThanOrEqual(40);
        });
    });

    test('/usage dashboard renders KPI cards, accessible timeframe group, Browser Family, and Pipeline Lab', async () => {
        const originalFetch = global.fetch;
        global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;

        try {
            render(
                <MemoryRouter initialEntries={['/usage']}>
                    <Usage />
                </MemoryRouter>
            );

            expect(await screen.findByText(/Live Usage/i)).toBeInTheDocument();
            expect(screen.getByText(/Iglu Schema Registry & Contract Enforcement/i)).toBeInTheDocument();
            expect(screen.getByText(/Browser Family/i)).toBeInTheDocument();
            expect(screen.getByText(/1\. Fire Valid TP2 Event/i)).toBeInTheDocument();
            expect(screen.getByText(/2\. Trigger Schema Violation/i)).toBeInTheDocument();
            expect(screen.getByText(/3\. Trigger Unknown Schema/i)).toBeInTheDocument();
            expect(screen.getByText(IGLU_SCHEMAS.cheatsheetSearch)).toBeInTheDocument();

            const timeframeGroup = screen.getByRole('group', { name: /Analytics timeframe/i });
            expect(timeframeGroup).toBeInTheDocument();
            const btn30 = screen.getByRole('button', { name: '30d' });
            const btn7 = screen.getByRole('button', { name: '7d' });
            expect(btn30).toHaveAttribute('aria-pressed', 'true');
            expect(btn7).toHaveAttribute('aria-pressed', 'false');

            fireEvent.click(btn7);
            await waitFor(() => {
                expect(btn7).toHaveAttribute('aria-pressed', 'true');
            });
        } finally {
            global.fetch = originalFetch;
        }
    });

    test('the delayed refresh after a lab event asks for the timeframe that is selected then', async () => {
        const originalFetch = global.fetch;
        const overviewUrls: string[] = [];
        global.fetch = jest.fn((input: RequestInfo | URL) => {
            const url = String(input);
            if (url.includes('/api/usage/overview')) {
                overviewUrls.push(url);
                return Promise.reject(new Error('offline'));
            }
            // The collector accepts the lab event.
            return Promise.resolve({
                ok: true,
                status: 200,
                headers: new Headers({ 'content-type': 'application/json' }),
                json: async () => ({ accepted: 1, quarantined: 0 }),
            });
        }) as unknown as typeof fetch;

        jest.useFakeTimers();
        try {
            render(
                <MemoryRouter initialEntries={['/usage']}>
                    <Usage />
                </MemoryRouter>
            );
            await act(async () => {});

            fireEvent.click(screen.getByText(/1\. Fire Valid TP2 Event/i));
            await act(async () => {});
            await act(async () => {});
            expect(overviewUrls.some(url => url.includes('days=30') && url.includes('fresh=1'))).toBe(true);

            // The visitor switches the timeframe before the delayed refresh runs.
            fireEvent.click(screen.getByRole('button', { name: '7d' }));
            await act(async () => {});
            overviewUrls.length = 0;
            await act(async () => { jest.advanceTimersByTime(6000); });

            expect(overviewUrls).toHaveLength(1);
            expect(overviewUrls[0]).toContain('days=7');
            expect(overviewUrls[0]).toContain('fresh=1');
        } finally {
            jest.useRealTimers();
            global.fetch = originalFetch;
        }
    });
});
