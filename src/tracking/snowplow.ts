import {
    newTracker,
    enableActivityTracking,
    trackPageView,
    trackSelfDescribingEvent,
    addGlobalContexts,
    setCustomUrl,
    BrowserPlugin,
    Payload,
} from '@snowplow/browser-tracker';
import {
    BulkActionType,
    CHEATSHEET_VERSION,
    CheatsheetContextEntity,
    CheatsheetView,
    IGLU_SCHEMAS,
    ParameterInteractionEvent,
} from './schemas';
import { recordTP2Payload } from './eventLog';
import { getThemeName } from '../utils/theme';

const TRACKER_ID = 'spCheatsheet';
export const COLLECTOR_PATH = '/t/v2';

let initialized = false;
// The tracker's session id of this page load, as seen on its last event. Kept in memory only.
let sessionId: string | null = null;

// The page keeps the visitor's search in the URL (?q=). Search terms are tracked sanitized, as
// their own event, so the URL sent with every event is the page without query string and fragment.
function pageUrlWithoutQuery(): string {
    return `${window.location.origin}${window.location.pathname}`;
}

export function stripUrlQuery(url: string): string {
    const cut = url.search(/[?#]/);
    return cut === -1 ? url : url.slice(0, cut);
}

/**
 * Cuts query string and fragment from the page URL and the referrer of every event before it is
 * sent. setCustomUrl covers the page URL, but not the referrer: after a URL change inside the page
 * the tracker reports the previous address as referrer, and that address holds the search (?q=).
 */
function createUrlPrivacyPlugin(): BrowserPlugin {
    return {
        beforeTrack: (payloadBuilder) => {
            const payload = payloadBuilder.getPayload();
            for (const key of ['url', 'refr']) {
                const value = payload[key];
                if (typeof value === 'string' && /[?#]/.test(value)) {
                    const clean = stripUrlQuery(value);
                    if (clean) {
                        payloadBuilder.add(key, clean);
                    } else {
                        // payloadBuilder.add ignores empty strings, so remove the raw key directly.
                        delete payload[key];
                    }
                }
            }
        },
    };
}

const currentContext: CheatsheetContextEntity = {
    cheatsheet_version: CHEATSHEET_VERSION,
    theme: 'dark',
    view: 'cheatsheet',
    active_filter_length: 0,
    visible_parameter_count: 0,
};

export function getCheatsheetContextSnapshot(): CheatsheetContextEntity {
    return { ...currentContext };
}

function getCollectorBaseUrl(): string {
    if (process.env.REACT_APP_SNOWPLOW_COLLECTOR) {
        return process.env.REACT_APP_SNOWPLOW_COLLECTOR.replace(/\/+$/, '');
    }
    if (typeof window !== 'undefined' && window.location && window.location.origin) {
        return window.location.origin;
    }
    return 'http://localhost:8787';
}

function encodeBase64UrlJson(value: unknown): string {
    const json = JSON.stringify(value);
    const bytes = typeof TextEncoder !== 'undefined'
        ? new TextEncoder().encode(json)
        : new Uint8Array(unescape(encodeURIComponent(json)).split('').map((c) => c.charCodeAt(0)));
    let binary = '';
    for (let i = 0; i < bytes.length; i += 1) {
        binary += String.fromCharCode(bytes[i]);
    }
    return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Custom Snowplow Browser Tracker Plugin that mirrors every emitted TP2 payload
 * into the in-browser Protocol Inspector ring buffer on /usage.
 */
function createInspectorPlugin(): BrowserPlugin {
    return {
        afterTrack: (payload: Payload) => {
            if (typeof payload.sid === 'string') sessionId = payload.sid;
            recordTP2Payload(payload as Record<string, unknown>, { source: 'tracker' });
        },
    };
}

/**
 * Sanitize user search input before emitting analytics:
 * - Lowercase & collapse whitespace
 * - Drop email-like / URL-like / long token strings to prevent accidental PII leakage
 * - Truncate to 48 characters matching the Iglu schema maxLength
 */
export function sanitizeSearchTerm(raw: string): string | null {
    const trimmed = raw.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!trimmed) {
        return null;
    }
    if (trimmed.includes('@') || /https?:\/\//i.test(trimmed) || /[0-9]{9,}/.test(trimmed)) {
        return '[redacted]';
    }
    return trimmed.slice(0, 48);
}

export function initSnowplow(options?: { allowInTest?: boolean }): void {
    if (initialized || typeof window === 'undefined') {
        return;
    }
    // Avoid firing live network beacons during automated Jest unit tests unless explicitly opted in.
    if (process.env.NODE_ENV === 'test' && !options?.allowInTest) {
        return;
    }

    currentContext.theme = getThemeName();
    initialized = true;

    try {
        newTracker(TRACKER_ID, getCollectorBaseUrl(), {
            appId: 'snowplow-cheatsheet',
            platform: 'web',
            eventMethod: 'post',
            postPath: COLLECTOR_PATH,
            encodeBase64: true,
            bufferSize: 1,
            maxPostBytes: 40000,
            // Cookieless, privacy-first first-party tracking (no cookies, no localStorage IDs).
            // withSessionTracking keeps a random session id in memory, because nothing is stored:
            // it lasts for this page load and lets the collector count visits without cookies or IP.
            anonymousTracking: { withServerAnonymisation: true, withSessionTracking: true },
            stateStorageStrategy: 'none',
            discoverRootDomain: false,
            contexts: {
                webPage: true,
            },
            plugins: [createUrlPrivacyPlugin(), createInspectorPlugin()],
        });

        addGlobalContexts([
            () => ({
                schema: IGLU_SCHEMAS.cheatsheetContext,
                data: { ...currentContext },
            }),
        ], [TRACKER_ID]);

        enableActivityTracking({
            minimumVisitLength: 5,
            heartbeatDelay: 10,
        }, [TRACKER_ID]);
    } catch {
        initialized = false;
    }
}

export function updateCheatsheetContext(patch: Partial<CheatsheetContextEntity>): void {
    if (patch.theme !== undefined) currentContext.theme = patch.theme;
    if (patch.view !== undefined) currentContext.view = patch.view;
    if (patch.active_filter_length !== undefined) {
        currentContext.active_filter_length = Math.max(0, Math.min(200, Math.floor(patch.active_filter_length)));
    }
    if (patch.visible_parameter_count !== undefined) {
        currentContext.visible_parameter_count = Math.max(0, Math.min(500, Math.floor(patch.visible_parameter_count)));
    }
}

export function trackRoutePageView(view: CheatsheetView, title?: string): void {
    initSnowplow();
    if (view !== 'cheatsheet') {
        updateCheatsheetContext({
            view,
            theme: getThemeName(),
            active_filter_length: 0,
            visible_parameter_count: 0,
        });
    } else {
        updateCheatsheetContext({ view, theme: getThemeName() });
    }
    if (!initialized) return;
    try {
        setCustomUrl(pageUrlWithoutQuery(), [TRACKER_ID]);
        trackPageView({ title }, [TRACKER_ID]);
    } catch {
        // Non-blocking telemetry
    }
}

export function trackCheatsheetSearch(
    rawTerm: string,
    resultCount: number,
    matchingCategories: number
): void {
    initSnowplow();
    const sanitized = sanitizeSearchTerm(rawTerm);
    if (!sanitized || !initialized) return;

    try {
        trackSelfDescribingEvent({
            event: {
                schema: IGLU_SCHEMAS.cheatsheetSearch,
                data: {
                    search_term: sanitized,
                    query_length: Math.max(1, Math.min(200, rawTerm.trim().length)),
                    result_count: Math.max(0, Math.min(500, resultCount)),
                    matching_categories: Math.max(0, Math.min(100, matchingCategories)),
                    is_zero_result: resultCount === 0,
                },
            },
        }, [TRACKER_ID]);
    } catch {
        // Non-blocking telemetry
    }
}

export function trackParameterInteraction(event: ParameterInteractionEvent): void {
    initSnowplow();
    if (!initialized) return;

    try {
        const data: Record<string, unknown> = {
            action: event.action,
            category_title: event.category_title.slice(0, 120),
            parameter_name: event.parameter_name.slice(0, 64),
            subcategory_title: event.subcategory_title.slice(0, 160),
        };
        if (event.copied_field !== undefined && event.copied_field !== null) {
            data.copied_field = event.copied_field.replace(/:$/, '').slice(0, 64);
        }
        trackSelfDescribingEvent({
            event: {
                schema: IGLU_SCHEMAS.parameterInteraction,
                data,
            },
        }, [TRACKER_ID]);
    } catch {
        // Non-blocking telemetry
    }
}

export function trackBulkAction(action: BulkActionType): void {
    initSnowplow();
    if (!initialized) return;

    try {
        trackSelfDescribingEvent({
            event: {
                schema: IGLU_SCHEMAS.bulkAction,
                data: { action },
            },
        }, [TRACKER_ID]);
    } catch {
        // Non-blocking telemetry
    }
}

export type LabEventKind = 'valid' | 'schema_violation' | 'unknown_schema';

export interface LabEventResult {
    kind: LabEventKind;
    ok: boolean;
    offline: boolean;
    status: number | null;
    summary: string;
    responseBody?: Record<string, unknown>;
}

function makeUuid(): string {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
        const r = Math.floor(Math.random() * 16);
        const v = ch === 'x' ? r : ((r & 0x3) | 0x8);
        return v.toString(16);
    });
}

/**
 * Interactive Bad-Event & Iglu Validation Lab helper used on /usage.
 * Sends a spec-compliant Snowplow TP2 payload directly to /t/v2 so visitors can observe
 * real good-event ingestion vs. bad-event quarantine in action.
 */
export async function fireLabEvent(kind: LabEventKind): Promise<LabEventResult> {
    const nowMs = String(Date.now());
    const eid = makeUuid();

    let unstructInner: { schema: string; data: Record<string, unknown> };
    if (kind === 'valid') {
        unstructInner = {
            schema: IGLU_SCHEMAS.parameterInteraction,
            data: {
                action: 'expand',
                category_title: 'Self-describing events',
                parameter_name: 'ue_px',
                subcategory_title: 'Event properties (Base64 encoded)',
            },
        };
    } else if (kind === 'schema_violation') {
        unstructInner = {
            schema: IGLU_SCHEMAS.parameterInteraction,
            data: {
                action: 'not_a_valid_enum_value',
                category_title: 'Self-describing events',
                // Deliberately missing required `parameter_name` and `subcategory_title`
                unexpected_extra_field: 'fails additionalProperties: false',
            },
        };
    } else {
        unstructInner = {
            schema: 'iglu:digital.hermann/nonexistent_event/jsonschema/9-9-9',
            data: {
                example: 'Unregistered SchemaVer 9-9-9 triggers Iglu resolution failure',
            },
        };
    }

    const ueEnvelope = {
        schema: 'iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0',
        data: unstructInner,
    };
    const cxEnvelope = {
        schema: 'iglu:com.snowplowanalytics.snowplow/contexts/jsonschema/1-0-1',
        data: [
            {
                schema: IGLU_SCHEMAS.cheatsheetContext,
                data: { ...currentContext, view: 'usage' },
            },
        ],
    };

    const tp2Event: Record<string, string> = {
        e: 'ue',
        eid,
        dtm: nowMs,
        stm: nowMs,
        tv: 'js-4.10.3-lab',
        tna: TRACKER_ID,
        aid: 'snowplow-cheatsheet',
        p: 'web',
        url: typeof window !== 'undefined' ? pageUrlWithoutQuery() : 'https://cheatsheet.local/usage',
        page: 'Snowplow Usage & Pipeline Lab',
        ue_px: encodeBase64UrlJson(ueEnvelope),
        cx: encodeBase64UrlJson(cxEnvelope),
    };

    // Same visit as the tracker's own events, so a lab event doesn't count as another visitor.
    if (sessionId) tp2Event.sid = sessionId;

    const batchPayload = {
        schema: 'iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4',
        data: [tp2Event],
    };

    try {
        const res = await fetch(`${getCollectorBaseUrl()}${COLLECTOR_PATH}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json; charset=UTF-8',
                'SP-Anonymous': '*',
                'X-Snowplow-Debug': '1',
            },
            body: JSON.stringify(batchPayload),
        });

        const contentType = res.headers.get('content-type') || '';
        const body = contentType.includes('application/json')
            ? ((await res.json()) as Record<string, unknown>)
            : undefined;

        const isCollectorJson = Boolean(body && typeof body.accepted === 'number' && typeof body.quarantined === 'number');
        // The collector is there, but this browser has sent too many events in the last minute.
        if (res.status === 429) {
            const detail = 'The collector is rate limiting this browser (HTTP 429). Wait a minute and try again. Event captured in the local TP2 Inspector below.';
            recordTP2Payload(tp2Event, { source: 'lab', labKind: kind, labStatus: 'offline', labDetail: detail });
            return {
                kind,
                ok: false,
                // Not processed by the collector: shown like an unreachable collector, with its own text.
                offline: true,
                status: res.status,
                summary: detail,
            };
        }
        if (!res.ok || !isCollectorJson) {
            const detail = `Local dev server returned HTTP ${res.status} without the Cloudflare Worker collector attached. Event captured in the local TP2 Inspector below.`;
            recordTP2Payload(tp2Event, { source: 'lab', labKind: kind, labStatus: 'offline', labDetail: detail });
            return {
                kind,
                ok: false,
                offline: true,
                status: res.status,
                summary: detail,
            };
        }

        const quarantined = Number(body?.quarantined || 0);
        const accepted = Number(body?.accepted || 0);
        const labStatus = quarantined > 0 ? 'quarantined' : 'accepted';
        const errors = Array.isArray(body?.errors) ? (body?.errors as string[]) : [];
        const summary = quarantined > 0
            ? `Quarantined to D1 bad_events (${errors[0] || 'Iglu validation failure'})`
            : `Validated against Iglu & persisted to D1 atomic_events (${accepted} accepted)`;

        recordTP2Payload(tp2Event, { source: 'lab', labKind: kind, labStatus, labDetail: summary });
        return {
            kind,
            ok: true,
            offline: false,
            status: res.status,
            summary,
            responseBody: body,
        };
    } catch {
        const detail = 'Edge collector not reachable in local CRA dev mode. Event captured in the local TP2 Inspector below.';
        recordTP2Payload(tp2Event, { source: 'lab', labKind: kind, labStatus: 'offline', labDetail: detail });
        return {
            kind,
            ok: false,
            offline: true,
            status: null,
            summary: detail,
        };
    }
}
