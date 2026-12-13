export interface DecodedSelfDescribing {
    schema: string;
    data: Record<string, unknown>;
}

export type CapturedLabKind = 'valid' | 'schema_violation' | 'unknown_schema';

export interface CapturedTP2Event {
    id: string;
    capturedAt: string;
    eventType: string;
    eventName: string;
    schemaUri: string | null;
    rawPayload: Record<string, string>;
    decodedUnstruct: DecodedSelfDescribing | null;
    decodedContexts: DecodedSelfDescribing[];
    source: 'tracker' | 'lab';
    labKind?: CapturedLabKind;
    labStatus?: 'accepted' | 'quarantined' | 'offline';
    labDetail?: string;
}

type Listener = (events: CapturedTP2Event[]) => void;

const MAX_LOG_SIZE = 80;
let eventLog: CapturedTP2Event[] = [];
const listeners: Listener[] = [];

function notify(): void {
    const snapshot = eventLog.slice();
    for (let i = 0; i < listeners.length; i += 1) {
        listeners[i](snapshot);
    }
}

export function decodeBase64UrlJson(encoded: string): unknown {
    try {
        const normalized = encoded.replace(/-/g, '+').replace(/_/g, '/');
        const padding = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
        const binary = window.atob(normalized + padding);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
        }
        const text = typeof TextDecoder !== 'undefined'
            ? new TextDecoder().decode(bytes)
            : decodeURIComponent(escape(binary));
        return JSON.parse(text);
    } catch {
        return null;
    }
}

function parseJsonSafe(raw: string): unknown {
    try {
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

function extractSelfDescribing(envelope: unknown): DecodedSelfDescribing | null {
    if (!envelope || typeof envelope !== 'object') {
        return null;
    }
    const obj = envelope as Record<string, unknown>;
    if (obj.data && typeof obj.data === 'object') {
        const inner = obj.data as Record<string, unknown>;
        if (typeof inner.schema === 'string' && inner.data && typeof inner.data === 'object') {
            return {
                schema: inner.schema,
                data: inner.data as Record<string, unknown>,
            };
        }
    }
    if (typeof obj.schema === 'string' && obj.data && typeof obj.data === 'object') {
        return {
            schema: obj.schema,
            data: obj.data as Record<string, unknown>,
        };
    }
    return null;
}

function extractContexts(envelope: unknown): DecodedSelfDescribing[] {
    if (!envelope || typeof envelope !== 'object') {
        return [];
    }
    const obj = envelope as Record<string, unknown>;
    if (!Array.isArray(obj.data)) {
        return [];
    }
    const items: DecodedSelfDescribing[] = [];
    for (let i = 0; i < obj.data.length; i += 1) {
        const item = obj.data[i];
        if (item && typeof item === 'object') {
            const record = item as Record<string, unknown>;
            if (typeof record.schema === 'string' && record.data && typeof record.data === 'object') {
                items.push({
                    schema: record.schema,
                    data: record.data as Record<string, unknown>,
                });
            }
        }
    }
    return items;
}

export function normalizePayload(raw: Record<string, unknown>): Record<string, string> {
    const out: Record<string, string> = {};
    const keys = Object.keys(raw);
    for (let i = 0; i < keys.length; i += 1) {
        const k = keys[i];
        const v = raw[k];
        if (v !== undefined && v !== null) {
            out[k] = typeof v === 'string' ? v : String(v);
        }
    }
    return out;
}

export function recordTP2Payload(
    payload: Record<string, unknown>,
    options?: {
        source?: 'tracker' | 'lab';
        labKind?: CapturedLabKind;
        labStatus?: 'accepted' | 'quarantined' | 'offline';
        labDetail?: string;
    }
): CapturedTP2Event {
    const rawPayload = normalizePayload(payload);
    const eventType = rawPayload.e || 'unknown';

    let decodedUnstruct: DecodedSelfDescribing | null = null;
    if (rawPayload.ue_px) {
        decodedUnstruct = extractSelfDescribing(decodeBase64UrlJson(rawPayload.ue_px));
    } else if (rawPayload.ue_pr) {
        decodedUnstruct = extractSelfDescribing(parseJsonSafe(rawPayload.ue_pr));
    }

    let decodedContexts: DecodedSelfDescribing[] = [];
    if (rawPayload.cx) {
        decodedContexts = extractContexts(decodeBase64UrlJson(rawPayload.cx));
    } else if (rawPayload.co) {
        decodedContexts = extractContexts(parseJsonSafe(rawPayload.co));
    }

    const schemaUri = decodedUnstruct ? decodedUnstruct.schema : null;
    let eventName = eventType;
    if (eventType === 'pv') {
        eventName = 'page_view';
    } else if (eventType === 'pp') {
        eventName = 'page_ping';
    } else if (eventType === 'ue' && schemaUri) {
        const parts = schemaUri.replace(/^iglu:/, '').split('/');
        eventName = parts.length >= 2 ? parts[1] : schemaUri;
    }

    const entry: CapturedTP2Event = {
        id: rawPayload.eid || `local-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
        capturedAt: new Date().toISOString(),
        eventType,
        eventName,
        schemaUri,
        rawPayload,
        decodedUnstruct,
        decodedContexts,
        source: options?.source || 'tracker',
        labKind: options?.labKind,
        labStatus: options?.labStatus,
        labDetail: options?.labDetail,
    };

    eventLog = [entry, ...eventLog].slice(0, MAX_LOG_SIZE);
    notify();
    return entry;
}

export function getCapturedEvents(): CapturedTP2Event[] {
    return eventLog.slice();
}

export function clearCapturedEvents(): void {
    eventLog = [];
    notify();
}

export function subscribeEventLog(listener: Listener): () => void {
    listeners.push(listener);
    listener(eventLog.slice());
    return () => {
        const idx = listeners.indexOf(listener);
        if (idx >= 0) {
            listeners.splice(idx, 1);
        }
    };
}
