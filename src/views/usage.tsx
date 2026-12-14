import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useHistory } from 'react-router-dom';
import Header from '../components/header';
import Footer from '../components/footer';
import TimelineChart from '../components/usage/TimelineChart';
import HorizontalBars from '../components/usage/HorizontalBars';
import ProtocolInspector from '../components/usage/ProtocolInspector';
import PipelineLab from '../components/usage/PipelineLab';
import { CapturedTP2Event, subscribeEventLog } from '../tracking/eventLog';
import { CHEATSHEET_VERSION, SCHEMA_CATALOG } from '../tracking/schemas';
import { trackRoutePageView, updateCheatsheetContext } from '../tracking/snowplow';
import { UsageOverviewData } from '../types/usage';
import { looksLikeRequest } from '../utils/decode/decode';
import { isActiveSearch } from '../utils/filterCheatsheet';
import { withSearchParam } from '../utils/parameterLink';
import { Theme, applyTheme, getInitialTheme } from '../utils/theme';
import { DecodeLocationState } from './decode';

// A little longer than the collector's pause between two fresh computations (FRESH_COOLDOWN_MS).
const FRESH_FOLLOW_UP_MS = 5500;

function isOfflineInvalidLabEvent(ev: CapturedTP2Event): boolean {
    return (
        ev.source === 'lab' &&
        ev.labStatus === 'offline' &&
        (ev.labKind === 'schema_violation' || ev.labKind === 'unknown_schema')
    );
}

function isBadLocalEvent(ev: CapturedTP2Event): boolean {
    return ev.labStatus === 'quarantined' || isOfflineInvalidLabEvent(ev);
}

export function buildLocalFallbackOverview(localEvents: CapturedTP2Event[], windowDays: number): UsageOverviewData {
    const today = new Date().toISOString().slice(0, 10);
    let pageViews = 0;
    let pagePings = 0;
    let unstructEvents = 0;
    let badEvents = 0;
    let totalSearches = 0;
    let zeroResultSearches = 0;

    const searchCounts = new Map<string, { count: number; totalResults: number }>();
    const zeroCounts = new Map<string, number>();
    const paramMap = new Map<string, { category: string; expands: number; copies: number; docClicks: number; total: number }>();
    const copiedMap = new Map<string, number>();
    const schemaGood = new Map<string, { count: number; lastSeen: string }>();
    const schemaBad = new Map<string, number>();

    const recordGoodSchema = (uri: string, timestamp: string) => {
        const existing = schemaGood.get(uri) || { count: 0, lastSeen: timestamp };
        existing.count += 1;
        if (timestamp > existing.lastSeen) existing.lastSeen = timestamp;
        schemaGood.set(uri, existing);
    };

    for (let i = 0; i < localEvents.length; i += 1) {
        const ev = localEvents[i];
        if (isBadLocalEvent(ev)) {
            badEvents += 1;
            if (ev.schemaUri) {
                schemaBad.set(ev.schemaUri, (schemaBad.get(ev.schemaUri) || 0) + 1);
            }
            continue;
        }
        if (ev.eventType === 'pv') pageViews += 1;
        else if (ev.eventType === 'pp') pagePings += 1;
        else if (ev.eventType === 'ue') unstructEvents += 1;

        if (ev.schemaUri) {
            recordGoodSchema(ev.schemaUri, ev.capturedAt);
        }

        for (let c = 0; c < ev.decodedContexts.length; c += 1) {
            const ctx = ev.decodedContexts[c];
            if (ctx.schema) {
                recordGoodSchema(ctx.schema, ev.capturedAt);
            }
        }

        if (ev.decodedUnstruct) {
            const data = ev.decodedUnstruct.data;
            if (
                ev.eventName === 'cheatsheet_search' &&
                typeof data.search_term === 'string' &&
                data.search_term !== '[redacted]'
            ) {
                totalSearches += 1;
                const term = data.search_term;
                const resCount = Number(data.result_count || 0);
                const prev = searchCounts.get(term) || { count: 0, totalResults: 0 };
                prev.count += 1;
                prev.totalResults += resCount;
                searchCounts.set(term, prev);
                if (data.is_zero_result) {
                    zeroResultSearches += 1;
                    zeroCounts.set(term, (zeroCounts.get(term) || 0) + 1);
                }
            } else if (ev.eventName === 'parameter_interaction' && typeof data.parameter_name === 'string') {
                const param = data.parameter_name;
                const prev = paramMap.get(param) || {
                    category: String(data.category_title || 'General'),
                    expands: 0,
                    copies: 0,
                    docClicks: 0,
                    total: 0,
                };
                if (data.action === 'expand') prev.expands += 1;
                if (data.action === 'copy_value') prev.copies += 1;
                if (data.action === 'doc_click') prev.docClicks += 1;
                prev.total += 1;
                paramMap.set(param, prev);

                if (typeof data.copied_field === 'string' && data.copied_field) {
                    copiedMap.set(data.copied_field, (copiedMap.get(data.copied_field) || 0) + 1);
                }
            }
        }
    }

    const goodEvents = pageViews + pagePings + unstructEvents;
    const total = goodEvents + badEvents;

    return {
        generatedAt: new Date().toISOString(),
        windowDays,
        pipeline: {
            goodEvents,
            badEvents,
            validityRate: total > 0 ? Number(((goodEvents / total) * 100).toFixed(2)) : 100,
            uniqueSessions: goodEvents > 0 ? 1 : 0,
            pageViews,
            pagePings,
            unstructEvents,
            estimatedEngagedMinutes: Number(((pagePings * 10) / 60).toFixed(1)),
            totalSearches,
            zeroResultSearches,
            zeroResultRate: totalSearches > 0 ? Number(((zeroResultSearches / totalSearches) * 100).toFixed(1)) : 0,
        },
        dailyTimeline: goodEvents + badEvents > 0
            ? [{ date: today, good: goodEvents, bad: badEvents, pageViews, pagePings, unstruct: unstructEvents }]
            : [],
        topSearches: Array.from(searchCounts.entries())
            .map(([term, stats]) => ({
                term,
                count: stats.count,
                avgResults: Number((stats.totalResults / stats.count).toFixed(1)),
            }))
            .sort((a, b) => b.count - a.count),
        zeroResultSearches: Array.from(zeroCounts.entries())
            .map(([term, count]) => ({ term, count }))
            .sort((a, b) => b.count - a.count),
        topParameters: Array.from(paramMap.entries())
            .map(([parameter, stats]) => ({ parameter, ...stats }))
            .sort((a, b) => b.total - a.total),
        topCopiedFields: Array.from(copiedMap.entries())
            .map(([field, count]) => ({ field, count }))
            .sort((a, b) => b.count - a.count),
        schemaMetrics: SCHEMA_CATALOG.map((entry) => {
            const good = schemaGood.get(entry.uri);
            return {
                schemaUri: entry.uri,
                goodCount: good ? good.count : 0,
                badCount: schemaBad.get(entry.uri) || 0,
                lastSeen: good ? good.lastSeen : null,
            };
        }),
        breakdowns: {
            countries: goodEvents > 0 ? [{ label: 'LOCAL', count: goodEvents }] : [],
            devices: goodEvents > 0 ? [{ label: 'Browser Session', count: goodEvents }] : [],
            browsers: goodEvents > 0 ? [{ label: 'Local Browser', count: goodEvents }] : [],
            referrers: goodEvents > 0 ? [{ label: 'direct', count: goodEvents }] : [],
        },
        recentGood: localEvents
            .filter((ev) => !isBadLocalEvent(ev))
            .slice(0, 10)
            .map((ev) => ({
                event_id: ev.id,
                derived_tstamp: ev.capturedAt,
                event: ev.eventType,
                event_name: ev.eventName,
                schema_uri: ev.schemaUri,
                page_urlpath: ev.rawPayload.url ? (() => { try { return new URL(ev.rawPayload.url).pathname; } catch { return '/'; } })() : '/',
                geo_country: 'LOCAL',
                dvce_type: 'Browser',
                br_family: 'Local',
                summary: `${ev.eventName}${ev.schemaUri ? ` (${ev.schemaUri.split('/').pop()})` : ''}${ev.labStatus === 'offline' ? ' [offline preview]' : ''}`,
            })),
        recentBad: localEvents
            .filter((ev) => isBadLocalEvent(ev))
            .slice(0, 10)
            .map((ev) => {
                const offlineInvalid = isOfflineInvalidLabEvent(ev);
                return {
                    id: ev.id,
                    collector_tstamp: ev.capturedAt,
                    failure_type: offlineInvalid ? 'offline_preview (expected quarantine)' : 'schema_violations',
                    schema_key: ev.schemaUri,
                    error_summary: offlineInvalid
                        ? `Offline preview — expected quarantine (${ev.labKind === 'unknown_schema' ? 'unregistered SchemaVer' : 'Iglu schema violation'})`
                        : (ev.labDetail || 'Validation failure'),
                };
            }),
    };
}

const KpiCard = ({
    label,
    value,
    hint,
    accentClass = 'text-gray-900 dark:text-white',
}: {
    label: string;
    value: string;
    hint: string;
    accentClass?: string;
}) => (
    <div className="p-4 bg-white border border-gray-200 rounded-lg dark:bg-gray-800 dark:border-gray-700">
        <div className="text-[11px] font-semibold tracking-wider uppercase text-gray-500 dark:text-gray-400">
            {label}
        </div>
        <div className={`mt-2 text-2xl font-bold font-mono ${accentClass}`}>
            {value}
        </div>
        <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">{hint}</div>
    </div>
);

const Usage = () => {
    const history = useHistory();
    const [search, setSearch] = useState('');
    const [theme, setTheme] = useState<Theme>(getInitialTheme);
    const [windowDays, setWindowDays] = useState<number>(30);
    const [remoteData, setRemoteData] = useState<UsageOverviewData | null>(null);
    const [loading, setLoading] = useState<boolean>(true);
    const [mode, setMode] = useState<'live' | 'local'>('local');
    const [localEvents, setLocalEvents] = useState<CapturedTP2Event[]>([]);
    const isMountedRef = useRef<boolean>(true);
    const requestSeqRef = useRef<number>(0);
    const abortControllerRef = useRef<AbortController | null>(null);
    const followUpTimerRef = useRef<number | null>(null);
    // The timeframe as it is when a delayed refresh runs, not as it was when the refresh was planned.
    const windowDaysRef = useRef<number>(windowDays);
    windowDaysRef.current = windowDays;

    // Before the page view below, which reads the theme from the page.
    useEffect(() => {
        applyTheme(theme);
        updateCheatsheetContext({ theme });
    }, [theme]);

    useEffect(() => {
        isMountedRef.current = true;
        trackRoutePageView('usage', 'Live Usage & Snowplow Pipeline — Cheatsheet');
        const unsubscribe = subscribeEventLog(setLocalEvents);
        return () => {
            isMountedRef.current = false;
            abortControllerRef.current?.abort();
            if (followUpTimerRef.current !== null) window.clearTimeout(followUpTimerRef.current);
            unsubscribe();
        };
    }, []);

    const fetchOverview = useCallback(async (days: number, fresh: boolean = false) => {
        const reqId = ++requestSeqRef.current;
        abortControllerRef.current?.abort();
        const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        abortControllerRef.current = controller;

        setLoading(true);
        try {
            const url = `/api/usage/overview?days=${days}${fresh ? '&fresh=1' : ''}`;
            const res = await fetch(url, {
                headers: { Accept: 'application/json' },
                signal: controller?.signal,
            });
            if (!isMountedRef.current || reqId !== requestSeqRef.current) {
                return;
            }
            const contentType = res.headers.get('content-type') || '';
            if (!res.ok || !contentType.includes('application/json')) {
                setRemoteData(null);
                setMode('local');
                return;
            }
            const json = (await res.json()) as UsageOverviewData;
            if (!isMountedRef.current || reqId !== requestSeqRef.current) {
                return;
            }
            if (json && json.pipeline) {
                setRemoteData(json);
                setMode('live');
            } else {
                setRemoteData(null);
                setMode('local');
            }
        } catch {
            if (!isMountedRef.current || reqId !== requestSeqRef.current) {
                return;
            }
            setRemoteData(null);
            setMode('local');
        } finally {
            if (isMountedRef.current && reqId === requestSeqRef.current) {
                setLoading(false);
            }
        }
    }, []);

    useEffect(() => {
        fetchOverview(windowDays);
    }, [fetchOverview, windowDays]);

    // The collector recomputes the overview at most once every 5 seconds, so the answer right
    // after a lab event can still be the one from before it. Ask again once that pause is over.
    const refreshAfterLabEvent = useCallback(() => {
        fetchOverview(windowDays, true);
        if (followUpTimerRef.current !== null) window.clearTimeout(followUpTimerRef.current);
        followUpTimerRef.current = window.setTimeout(() => {
            followUpTimerRef.current = null;
            fetchOverview(windowDaysRef.current, true);
        }, FRESH_FOLLOW_UP_MS);
    }, [fetchOverview, windowDays]);

    const data = useMemo(
        () => remoteData || buildLocalFallbackOverview(localEvents, windowDays),
        [remoteData, localEvents, windowDays]
    );

    return (
        <div className="flex flex-col min-h-screen font-sans">
            {/* The same header as on the cheat sheet and on /decode. A search goes to the cheat sheet
                once it is finished (Enter, or a picked suggestion); a pasted tracker request goes to
                the decoder as router state, so it never reaches a URL. Nothing typed here is tracked. */}
            <Header
                search={search}
                onSearch={(value, immediate) => {
                    const query = value.trim();
                    if (looksLikeRequest(query)) {
                        const state: DecodeLocationState = { input: query };
                        setSearch('');
                        history.push('/decode', state);
                        return;
                    }
                    setSearch(value);
                    if (immediate && isActiveSearch(query)) {
                        history.push(`/${withSearchParam('', query)}`);
                    }
                }}
                onClearSearch={() => setSearch('')}
                autoFocusSearch={false}
                theme={theme}
                onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
            />

            <main className="flex-1 w-full px-4 mx-auto max-w-screen-2xl sm:px-6">
                {/* Page title, with the controls that used to sit in the page's own header */}
                <div className="flex flex-col gap-4 pt-6 pb-6 sm:pt-14 sm:pb-8 lg:flex-row lg:items-end lg:justify-between">
                    <h1 className="flex flex-wrap items-center gap-x-3 gap-y-2 text-2xl font-bold tracking-tight text-gray-900 sm:text-4xl dark:text-white">
                        Live Usage
                        <span className="inline-flex items-center h-6 px-2 text-xs font-bold tracking-wide text-white rounded-md bg-primary">
                            TP2 + Iglu + D1
                        </span>
                    </h1>

                    <div className="flex flex-wrap items-center gap-2 tracking-wide">
                        <div
                            role="group"
                            aria-label="Analytics timeframe"
                            className="inline-flex overflow-hidden border border-gray-300 rounded-md dark:border-gray-700"
                        >
                            {[7, 30, 90].map((d) => (
                                <button
                                    key={d}
                                    type="button"
                                    aria-pressed={windowDays === d}
                                    onClick={() => setWindowDays(d)}
                                    className={`px-3 py-1.5 text-xs font-mono transition-colors ${
                                        windowDays === d
                                            ? 'bg-primary text-white font-semibold'
                                            : 'bg-white text-gray-600 hover:bg-gray-100 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700'
                                    }`}
                                >
                                    {d}d
                                </button>
                            ))}
                        </div>

                        <button
                            type="button"
                            onClick={() => fetchOverview(windowDays, true)}
                            disabled={loading}
                            className="px-3 py-1.5 text-xs font-medium text-gray-700 border border-gray-300 rounded-md hover:bg-gray-100 dark:text-gray-200 dark:border-gray-600 dark:hover:bg-gray-800 disabled:opacity-50"
                        >
                            {loading ? 'Refreshing...' : 'Refresh'}
                        </button>
                    </div>
                </div>

                <div className="tracking-wide space-y-8">
                {/* Pipeline Mode Status Banner */}
                <section className={`p-4 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-3 ${
                    mode === 'live'
                        ? 'bg-green-500/10 border-green-500/30 text-green-800 dark:text-green-200'
                        : 'bg-purple-500/10 border-primary/40 text-purple-900 dark:text-purple-200'
                }`}>
                    <div className="flex items-center space-x-2.5">
                        <span className={`inline-block w-2.5 h-2.5 rounded-full ${mode === 'live' ? 'bg-green-400' : 'bg-purple-400'}`} />
                        {mode === 'live' ? (
                            <span>
                                <strong>Live Edge Pipeline Connected:</strong> First-party <code className="font-mono">@snowplow/browser-tracker</code> → Cloudflare Worker TP2 Collector &amp; Iglu Validator → Cloudflare D1 (SQLite). Cookieless &amp; IP-anonymized.
                            </span>
                        ) : (
                            <span>
                                <strong>Local Session Mode:</strong> Cloudflare Worker API (<code className="font-mono">/api/usage/overview</code>) is not running in standalone CRA dev mode. Showing live telemetry captured directly from your browser&apos;s Snowplow tracker plugin. Run <code className="font-mono">npm --prefix worker run dev</code> to test the full D1 SQLite pipeline locally.
                            </span>
                        )}
                    </div>
                    <span className="font-mono opacity-80">
                        v{CHEATSHEET_VERSION} · {mode === 'live' ? `Updated ${data.generatedAt.slice(11, 19)} UTC` : `${localEvents.length} local events`}
                    </span>
                </section>

                {/* KPI Strip */}
                <section className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
                    <KpiCard
                        label="Good Events"
                        value={String(data.pipeline.goodEvents)}
                        hint={`pv=${data.pipeline.pageViews} · pp=${data.pipeline.pagePings} · ue=${data.pipeline.unstructEvents}`}
                    />
                    <KpiCard
                        label="Iglu Validity"
                        value={`${data.pipeline.validityRate}%`}
                        hint={`${data.pipeline.badEvents} quarantined to bad_events`}
                        accentClass={
                            data.pipeline.validityRate >= 95
                                ? 'text-green-600 dark:text-green-400'
                                : 'text-amber-700 dark:text-yellow-400'
                        }
                    />
                    <KpiCard
                        label="Daily Visits"
                        value={String(data.pipeline.uniqueSessions)}
                        hint="Page loads, counted without cookies or IP"
                    />
                    <KpiCard
                        label="Engaged Time"
                        value={`${data.pipeline.estimatedEngagedMinutes}m`}
                        hint="Derived from Snowplow page pings"
                    />
                    <KpiCard
                        label="Searches"
                        value={String(data.pipeline.totalSearches)}
                        hint={`${data.pipeline.zeroResultRate}% zero-result gap`}
                    />
                    <KpiCard
                        label="Iglu Schemas"
                        value={String(SCHEMA_CATALOG.length)}
                        hint="SchemaVer 1-0-0 enforced"
                        accentClass="text-primary dark:text-purple-300"
                    />
                </section>

                {/* Timeline */}
                <section className="p-5 bg-white border border-gray-200 rounded-lg dark:bg-gray-800 dark:border-gray-700">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                        <div>
                            <h2 className="text-base font-semibold text-gray-800 dark:text-gray-100">
                                Event Volume &amp; Good/Bad Stream Split ({data.windowDays}d)
                            </h2>
                            <p className="text-xs text-gray-500 dark:text-gray-400">
                                Modeled from canonical <code className="font-mono">atomic_events</code> and quarantined <code className="font-mono">bad_events</code> in D1 SQLite.
                            </p>
                        </div>
                    </div>
                    <TimelineChart data={data.dailyTimeline} />
                </section>

                {/* Product Intelligence Grid */}
                <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                    <div className="p-5 bg-white border border-gray-200 rounded-lg lg:col-span-2 dark:bg-gray-800 dark:border-gray-700">
                        <h2 className="text-base font-semibold text-gray-800 dark:text-gray-100">
                            Most Interacted Snowplow Parameters
                        </h2>
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                            Powered by <code className="font-mono break-all">iglu:digital.hermann/parameter_interaction/jsonschema/1-0-0</code>
                        </p>
                        {data.topParameters.length === 0 ? (
                            <p className="mt-4 text-xs italic text-gray-500 dark:text-gray-400">
                                No parameter interactions recorded yet. Expand a parameter or click a cell on the cheatsheet to generate events.
                            </p>
                        ) : (
                            <div className="mt-4 overflow-x-auto">
                                <table className="w-full text-xs text-left">
                                    <thead>
                                        <tr className="border-b border-gray-200 text-gray-500 uppercase dark:border-gray-700 dark:text-gray-400">
                                            <th className="py-2 pr-3">Parameter</th>
                                            <th className="py-2 pr-3">Category</th>
                                            <th className="py-2 pr-3 text-right">Expands</th>
                                            <th className="py-2 pr-3 text-right">Copies</th>
                                            <th className="py-2 pr-3 text-right">Doc Clicks</th>
                                            <th className="py-2 text-right">Total</th>
                                        </tr>
                                    </thead>
                                    <tbody className="font-mono">
                                        {data.topParameters.map((row) => (
                                            <tr key={row.parameter} className="border-b border-gray-100 dark:border-gray-700/60">
                                                <td className="py-2 pr-3">
                                                    <span className="px-2 py-0.5 font-bold text-white rounded bg-primary">
                                                        {row.parameter}
                                                    </span>
                                                </td>
                                                <td className="py-2 pr-3 font-sans text-gray-700 dark:text-gray-300">
                                                    {row.category}
                                                </td>
                                                <td className="py-2 pr-3 text-right">{row.expands}</td>
                                                <td className="py-2 pr-3 text-right">{row.copies}</td>
                                                <td className="py-2 pr-3 text-right">{row.docClicks}</td>
                                                <td className="py-2 font-bold text-right">{row.total}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>

                    <div className="space-y-6">
                        <HorizontalBars
                            title="Top Search Queries"
                            subtitle="Sanitized via cheatsheet_search/1-0-0"
                            items={data.topSearches.map((s) => ({
                                label: s.term,
                                count: s.count,
                                meta: `~${s.avgResults} hits`,
                            }))}
                            emptyText="No searches tracked yet."
                        />

                        <HorizontalBars
                            title="Zero-Result Content Gaps"
                            subtitle="Searches returning 0 cheatsheet parameters"
                            items={data.zeroResultSearches.map((s) => ({
                                label: s.term,
                                count: s.count,
                            }))}
                            emptyText="Zero missing-parameter searches so far."
                            barColorClass="bg-yellow-500"
                        />

                        <HorizontalBars
                            title="Most Copied Fields"
                            subtitle="Table properties copied to clipboard"
                            items={data.topCopiedFields.map((f) => ({ label: f.field, count: f.count }))}
                            emptyText="No copied table cells yet."
                            barColorClass="bg-indigo-500"
                        />
                    </div>
                </section>

                {/* Interactive Validation & Bad-Event Lab */}
                <PipelineLab onEventSent={refreshAfterLabEvent} />

                {/* Data Governance: Iglu Schema Registry & Bad-Event Quarantine */}
                <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                    <div className="p-5 bg-white border border-gray-200 rounded-lg dark:bg-gray-800 dark:border-gray-700">
                        <h2 className="text-base font-semibold text-gray-800 dark:text-gray-100">
                            Iglu Schema Registry &amp; Contract Enforcement
                        </h2>
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                            Every self-describing event and entity is validated at the edge against JSON Schemas in <code className="font-mono">iglu/schemas/digital.hermann/</code> and CI-verified with official Snowplow Micro.
                        </p>
                        <div className="mt-4 space-y-3">
                            {SCHEMA_CATALOG.map((schema) => {
                                const metric = data.schemaMetrics.find((m) => m.schemaUri === schema.uri);
                                return (
                                    <div key={schema.uri} className="p-3 border border-gray-200 rounded-md dark:border-gray-700 bg-gray-50 dark:bg-gray-900/50">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="text-xs font-mono font-semibold text-purple-700 break-all dark:text-purple-300">
                                                {schema.uri}
                                            </span>
                                            <span className="px-2 py-0.5 text-[10px] font-mono uppercase rounded bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300">
                                                {schema.kind}
                                            </span>
                                        </div>
                                        <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">
                                            {schema.description}
                                        </p>
                                        <div className="flex flex-wrap items-center gap-4 mt-2 text-[11px] font-mono">
                                            <span className="text-green-600 dark:text-green-400">
                                                good: {metric ? metric.goodCount : 0}
                                            </span>
                                            <span className="text-red-600 dark:text-red-400">
                                                bad: {metric ? metric.badCount : 0}
                                            </span>
                                            <span className="text-gray-500 dark:text-gray-400">
                                                required: {schema.requiredFields.join(', ')}
                                            </span>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    <div className="p-5 bg-white border border-gray-200 rounded-lg dark:bg-gray-800 dark:border-gray-700">
                        <h2 className="text-base font-semibold text-gray-800 dark:text-gray-100">
                            Quarantined Bad Events (<code className="font-mono text-sm">bad_events</code>)
                        </h2>
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                            Mirrors Snowplow <code className="font-mono">badrows/schema_violations</code> &amp; <code className="font-mono">adapter_failures</code>. Use the Pipeline Lab above to test live quarantine.
                        </p>
                        {data.recentBad.length === 0 ? (
                            <div className="p-6 mt-4 text-xs text-center text-gray-500 border border-dashed rounded-lg border-gray-300 dark:border-gray-700 dark:text-gray-400">
                                100% clean stream — zero bad events quarantined in this window.
                            </div>
                        ) : (
                            <div className="mt-4 space-y-2.5 max-h-96 overflow-y-auto pr-1">
                                {data.recentBad.map((bad) => (
                                    <div key={bad.id} className="p-3 border rounded-md border-red-500/30 bg-red-500/5">
                                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                                            <span className="px-1.5 py-0.5 rounded bg-red-500/20 text-red-500 dark:text-red-300 font-semibold">
                                                {bad.failure_type}
                                            </span>
                                            <span className="text-gray-500 dark:text-gray-400">
                                                {bad.collector_tstamp.slice(0, 19).replace('T', ' ')}Z
                                            </span>
                                        </div>
                                        {bad.schema_key && (
                                            <div className="mt-1 text-[11px] font-mono text-purple-600 break-all dark:text-purple-300">
                                                {bad.schema_key}
                                            </div>
                                        )}
                                        <div className="mt-1 text-xs text-red-700 dark:text-red-200">
                                            {bad.error_summary}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </section>

                {/* Live Browser TP2 Protocol Inspector */}
                <ProtocolInspector events={localEvents} />

                {/* Edge Enrichments & Audience Breakdowns */}
                <section className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
                    <HorizontalBars
                        title="Edge Geo (request.cf)"
                        subtitle="Zero-MaxMind Cloudflare country enrichment"
                        items={data.breakdowns.countries}
                        emptyText="No geo data yet."
                    />
                    <HorizontalBars
                        title="Device Type"
                        subtitle="Parsed from User-Agent at the edge"
                        items={data.breakdowns.devices}
                        emptyText="No device data yet."
                        barColorClass="bg-sky-500"
                    />
                    <HorizontalBars
                        title="Browser Family"
                        subtitle="Parsed from User-Agent at the edge"
                        items={data.breakdowns.browsers}
                        emptyText="No browser data yet."
                        barColorClass="bg-indigo-500"
                    />
                    <HorizontalBars
                        title="Referrer Medium"
                        subtitle="Snowplow-style referer classification"
                        items={data.breakdowns.referrers}
                        emptyText="No referrer data yet."
                        barColorClass="bg-emerald-500"
                    />
                </section>

                {/* Recent Atomic Events Stream & Architecture Decision Card */}
                <section className="grid grid-cols-1 gap-6 lg:grid-cols-3">
                    <div className="p-5 bg-white border border-gray-200 rounded-lg lg:col-span-2 dark:bg-gray-800 dark:border-gray-700">
                        <h2 className="text-base font-semibold text-gray-800 dark:text-gray-100">
                            Recent Validated Atomic Events
                        </h2>
                        {data.recentGood.length === 0 ? (
                            <p className="mt-4 text-xs italic text-gray-500 dark:text-gray-400">
                                No events recorded yet.
                            </p>
                        ) : (
                            <div className="mt-3 overflow-x-auto">
                                <table className="w-full text-xs">
                                    <thead>
                                        <tr className="border-b border-gray-200 text-left text-gray-500 uppercase dark:border-gray-700 dark:text-gray-400">
                                            <th className="py-2 pr-2">Time (UTC)</th>
                                            <th className="py-2 pr-2">Type</th>
                                            <th className="py-2 pr-2">Summary</th>
                                            <th className="py-2 text-right">Edge Geo</th>
                                        </tr>
                                    </thead>
                                    <tbody className="font-mono">
                                        {data.recentGood.map((ev) => (
                                            <tr key={ev.event_id} className="border-b border-gray-100 dark:border-gray-700/60">
                                                <td className="py-2 pr-2 text-gray-500 whitespace-nowrap dark:text-gray-400">
                                                    {ev.derived_tstamp.slice(11, 19)}
                                                </td>
                                                <td className="py-2 pr-2">
                                                    <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase text-white rounded bg-primary">
                                                        {ev.event}
                                                    </span>
                                                </td>
                                                <td className="py-2 pr-2 font-sans text-gray-800 dark:text-gray-200">
                                                    {ev.summary}
                                                </td>
                                                <td className="py-2 text-right text-gray-500 dark:text-gray-400">
                                                    {ev.geo_country} · {ev.dvce_type}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>

                    <div className="p-5 bg-white border border-gray-200 rounded-lg dark:bg-gray-800 dark:border-gray-700">
                        <h2 className="text-base font-semibold text-gray-800 dark:text-gray-100">
                            Why Edge TP2 + D1 Instead of Snowplow Mini?
                        </h2>
                        <ul className="mt-3 space-y-2.5 text-xs text-gray-600 dark:text-gray-300">
                            <li>
                                <strong className="text-gray-900 dark:text-white">Snowplow Mini is EOL:</strong> Retired November 11, 2026 and requires ~8 GB RAM for OpenSearch + Postgres + NSQ (no SQLite support).
                            </li>
                            <li>
                                <strong className="text-gray-900 dark:text-white">SLULA-Respecting:</strong> Official Snowplow Micro is restricted to non-production testing—so we run Micro in GitHub Actions CI to verify every Iglu schema on every PR.
                            </li>
                            <li>
                                <strong className="text-gray-900 dark:text-white">$0 Serverless Edge:</strong> The live site runs a spec-compliant Tracker Protocol v2 collector, clock-drift <code className="font-mono">derived_tstamp</code> enricher, and Iglu validator inside a Cloudflare Worker backed by D1 SQLite.
                            </li>
                            <li>
                                <strong className="text-gray-900 dark:text-white">Privacy by Design:</strong> Zero cookies, zero raw IP persistence, and sanitized search tokens.
                            </li>
                        </ul>
                    </div>
                </section>
                </div>
            </main>

            <Footer />
        </div>
    );
};

export default Usage;
