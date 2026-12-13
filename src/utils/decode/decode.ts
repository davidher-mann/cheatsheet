// Turns a raw Snowplow tracker request into named fields, using the cheat sheet (the /decode page).
// Accepts a GET collector URL or bare query string, a POST body ({schema, data: [events]}),
// one event object, or an array of events. Pure TypeScript with its own Base64 and UTF-8
// decoding, so it runs the same in the browser and in Jest. Nothing here touches the network.

import { EVENT_TYPES, getPayloadParameter, PARAMETERS } from './data';

export interface DecodedField {
    parameter: string;
    // As sent: URL-encoded for a GET request.
    value: string;
    // When it differs from value: the URL-decoded text, a time, split dimensions, or a pointer
    // to the decoded JSON.
    decoded?: unknown;
    title?: string;
    column_name?: string;
    type?: string;
    known: boolean;
}

export interface SelfDescribingJson {
    schema: string;
    // The warehouse column: ..._<major>, as every current loader names it (Snowflake, Databricks,
    // Redshift, and BigQuery since Loader 2.0). BigQuery Loader 1.x, and 2.x with legacyColumnMode,
    // append the full version instead; that legacy form is deliberately not shown.
    column_name?: string;
    data: unknown;
}

export interface DecodedEvent {
    event_type?: string;
    fields: DecodedField[];
    self_describing_event?: SelfDescribingJson;
    entities?: SelfDescribingJson[];
    warnings: string[];
}

export interface DecodeResult {
    format: string;
    payload_schema?: string;
    events: DecodedEvent[];
    warnings: string[];
}

const BASE64_PARAMETERS = ['ue_px', 'cx'];
const JSON_PARAMETERS = ['ue_pr', 'co'];
const TIMESTAMP_PARAMETERS = ['dtm', 'stm', 'ttm'];
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// Standard or URL-safe Base64, with or without padding.
export const base64ToBytes = (input: string): number[] => {
    const clean = input.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
    if (/[^A-Za-z0-9+/]/.test(clean) || clean.length % 4 === 1) throw new Error('not valid Base64');
    const bytes: number[] = [];
    let buffer = 0;
    let bits = 0;
    for (let i = 0; i < clean.length; i++) {
        buffer = (buffer << 6) | B64.indexOf(clean.charAt(i));
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            bytes.push((buffer >> bits) & 0xff);
            buffer &= (1 << bits) - 1;
        }
    }
    return bytes;
};

export const utf8Decode = (bytes: number[]): string => {
    let out = '';
    let i = 0;
    while (i < bytes.length) {
        const first = bytes[i++];
        let codePoint: number;
        let extra: number;
        if (first < 0x80) { codePoint = first; extra = 0; }
        else if (first >= 0xc2 && first < 0xe0) { codePoint = first & 0x1f; extra = 1; }
        else if (first >= 0xe0 && first < 0xf0) { codePoint = first & 0x0f; extra = 2; }
        else if (first >= 0xf0 && first < 0xf5) { codePoint = first & 0x07; extra = 3; }
        else throw new Error('not valid UTF-8');
        for (let k = 0; k < extra; k++) {
            const next = bytes[i++];
            if (next === undefined || (next & 0xc0) !== 0x80) throw new Error('not valid UTF-8');
            codePoint = (codePoint << 6) | (next & 0x3f);
        }
        if (codePoint > 0xffff) {
            codePoint -= 0x10000;
            out += String.fromCharCode(0xd800 + (codePoint >> 10), 0xdc00 + (codePoint & 0x3ff));
        } else {
            out += String.fromCharCode(codePoint);
        }
    }
    return out;
};

export const decodeBase64Json = (value: string): unknown => JSON.parse(utf8Decode(base64ToBytes(value)));

// "iglu:com.acme/my_event/jsonschema/1-0-2" → the warehouse column for it.
export const columnsForSchema = (prefix: 'unstruct_event' | 'contexts', schema: string)
    : { column_name?: string } => {
    const match = /^iglu:([^/]+)\/([^/]+)\/[^/]+\/(\d+)-(\d+)-(\d+)$/.exec(schema);
    if (!match) return {};
    const snake = (s: string) => s.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').toLowerCase();
    return { column_name: `${prefix}_${snake(match[1])}_${snake(match[2])}_${match[3]}` };
};

const toSelfDescribing = (prefix: 'unstruct_event' | 'contexts', json: unknown): SelfDescribingJson | undefined => {
    if (!json || typeof json !== 'object' || typeof (json as { schema?: unknown }).schema !== 'string') return undefined;
    const { schema, data } = json as { schema: string; data?: unknown };
    return { schema, ...columnsForSchema(prefix, schema), data };
};

const urlDecode = (raw: string, plusIsSpace: boolean): string =>
    decodeURIComponent(plusIsSpace ? raw.replace(/\+/g, ' ') : raw);

const describe = (e: unknown): string => (e instanceof Error ? e.message : String(e));

interface RawField {
    name: string;
    // As sent (URL-encoded for GET).
    value: string;
    // Already parsed, when a POST body carries JSON instead of a JSON string.
    json?: unknown;
    fromQuery: boolean;
}

const decodeEvent = (rawFields: RawField[]): DecodedEvent => {
    const event: DecodedEvent = { fields: [], warnings: [] };
    // No prototype: a parameter named toString or constructor is just a name.
    const seen: { [name: string]: string } = Object.create(null);

    rawFields.forEach(({ name, value, json, fromQuery }) => {
        const parameter = getPayloadParameter(name);
        const field: DecodedField = { parameter: name, value, known: !!parameter };
        if (parameter) {
            field.title = parameter.title;
            if (parameter.columnName) field.column_name = parameter.columnName;
            if (parameter.type) field.type = parameter.type;
        } else {
            event.warnings.push(`${name} is not in the cheat sheet: check the spelling (the cheat sheet covers the main parameters, so it may still be valid).`);
        }

        let text = value;
        if (fromQuery) {
            try {
                // Base64 may use + in its standard alphabet, so + stays + for it.
                text = urlDecode(value, BASE64_PARAMETERS.indexOf(name) === -1);
                if (text !== value) field.decoded = text;
            } catch (e) {
                event.warnings.push(`${name}: the value could not be URL-decoded (${describe(e)}).`);
            }
        }
        if (seen[name] !== undefined) event.warnings.push(`${name} is sent more than once.`);
        seen[name] = text;

        if (BASE64_PARAMETERS.indexOf(name) !== -1 || JSON_PARAMETERS.indexOf(name) !== -1) {
            let parsed: unknown = json;
            if (parsed === undefined) {
                try {
                    parsed = BASE64_PARAMETERS.indexOf(name) !== -1 ? decodeBase64Json(text) : JSON.parse(text);
                } catch (e) {
                    event.warnings.push(`${name}: could not decode the ${BASE64_PARAMETERS.indexOf(name) !== -1 ? 'Base64 ' : ''}JSON (${describe(e)}).`);
                }
            }
            if (parsed !== undefined) {
                if (name === 'ue_px' || name === 'ue_pr') {
                    const inner = parsed && typeof parsed === 'object' ? (parsed as { data?: unknown }).data : undefined;
                    const sde = toSelfDescribing('unstruct_event', inner);
                    if (sde) {
                        event.self_describing_event = sde;
                        field.decoded = 'see self_describing_event';
                    } else {
                        field.decoded = parsed;
                        event.warnings.push(`${name}: expected {schema: unstruct_event, data: {schema, data}}.`);
                    }
                } else {
                    const list = parsed && typeof parsed === 'object' ? (parsed as { data?: unknown }).data : undefined;
                    if (Array.isArray(list)) {
                        const entities = event.entities || (event.entities = []);
                        list.forEach((item, i) => {
                            const entity = toSelfDescribing('contexts', item);
                            if (entity) entities.push(entity);
                            else event.warnings.push(`${name}: entity ${i + 1} has no schema.`);
                        });
                        field.decoded = 'see entities';
                    } else {
                        field.decoded = parsed;
                        event.warnings.push(`${name}: expected {schema: contexts, data: [entities]}.`);
                    }
                }
            }
        } else if (TIMESTAMP_PARAMETERS.indexOf(name) !== -1 && /^\d{1,15}$/.test(text)) {
            field.decoded = new Date(Number(text)).toISOString();
        } else if (parameter && parameter.columnName && / and /.test(parameter.columnName)) {
            // res, vp, ds: "1280x1024" → one value per column.
            const size = /^(\d+)x(\d+)$/.exec(text);
            if (size) {
                const [first, second] = parameter.columnName.split(/\s+and\s+/);
                field.decoded = { [first]: Number(size[1]), [second]: Number(size[2]) };
            }
        }

        if (parameter && parameter.allowedValues && parameter.allowedValues.indexOf(', ') !== -1) {
            const allowed = parameter.allowedValues.split(/,\s*/);
            if (allowed.indexOf(text) === -1) {
                event.warnings.push(`${name}=${text} is not one of the allowed values: ${parameter.allowedValues}.`);
            }
        }

        event.fields.push(field);
    });

    const e = seen.e;
    if (e !== undefined) {
        event.event_type = Object.prototype.hasOwnProperty.call(EVENT_TYPES, e) ? `${e} → ${EVENT_TYPES[e]}` : e;
    }
    PARAMETERS.forEach(p => {
        if (!p.required || p.header || seen[p.parameter] !== undefined) return;
        if (p.requiredFor && p.requiredFor !== e) return;
        const scope = p.requiredFor ? ` for e=${p.requiredFor}` : '';
        event.warnings.push(`Missing required parameter ${p.parameter} (${p.title})${scope}.`);
    });
    const hasEventProperties = seen.ue_px !== undefined || seen.ue_pr !== undefined;
    if (e === 'ue' && !hasEventProperties) {
        event.warnings.push('e=ue needs the event properties: ue_px or ue_pr is missing.');
    }
    if (e !== undefined && e !== 'ue' && hasEventProperties) {
        event.warnings.push(`ue_px / ue_pr is only read for e=ue, but e=${e}.`);
    }
    return event;
};

// "https://collector/i?e=pv&…", "/i?e=pv&…", "GET /i?e=pv&… HTTP/1.1" or "e=pv&…"
const queryFields = (input: string): RawField[] => {
    let query = input;
    const question = query.indexOf('?');
    if (question !== -1 && (question < query.indexOf('=') || query.indexOf('=') === -1)) {
        query = query.slice(question + 1);
    }
    query = query.split(/[\s#]/)[0];
    if (query.indexOf('=') === -1) {
        throw new Error('input is neither a query string (e=pv&…), a collector URL nor a JSON body.');
    }
    const fields: RawField[] = [];
    query.split('&').forEach(pair => {
        if (!pair) return;
        const equals = pair.indexOf('=');
        const rawName = equals === -1 ? pair : pair.slice(0, equals);
        let name = rawName;
        try { name = urlDecode(rawName, true); } catch (e) { /* keep the raw name */ }
        fields.push({ name, value: equals === -1 ? '' : pair.slice(equals + 1), fromQuery: true });
    });
    return fields;
};

const objectFields = (event: { [key: string]: unknown }): RawField[] =>
    Object.keys(event).map(name => {
        const value = event[name];
        if (value !== null && typeof value === 'object') {
            return { name, value: JSON.stringify(value), json: value, fromQuery: false };
        }
        return { name, value: String(value), fromQuery: false };
    });

const isObject = (v: unknown): v is { [key: string]: unknown } =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

export const decodePayload = (input: string): DecodeResult => {
    const text = input.trim();
    if (!text) throw new Error('input is empty.');

    if (text.charAt(0) !== '{' && text.charAt(0) !== '[') {
        return { format: 'GET query string', events: [decodeEvent(queryFields(text))], warnings: [] };
    }

    let body: unknown;
    try {
        body = JSON.parse(text);
    } catch (e) {
        throw new Error(`input starts like JSON but is not valid JSON (${describe(e)}).`);
    }

    const result: DecodeResult = { format: '', events: [], warnings: [] };
    let items: unknown[];
    if (Array.isArray(body)) {
        result.format = 'array of events';
        items = body;
    } else if (isObject(body) && Array.isArray(body.data)) {
        result.format = 'POST body (payload_data)';
        if (typeof body.schema === 'string') result.payload_schema = body.schema;
        if (typeof body.schema !== 'string' || body.schema.indexOf('/payload_data/') === -1) {
            result.warnings.push('A POST body has schema iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4 (or another 1-0-x).');
        }
        items = body.data;
    } else if (isObject(body)) {
        result.format = 'event object';
        items = [body];
    } else {
        throw new Error('the JSON is neither an event, an array of events nor a POST body {schema, data: [events]}.');
    }

    items.forEach((item, i) => {
        if (isObject(item)) result.events.push(decodeEvent(objectFields(item)));
        else result.warnings.push(`Item ${i + 1} is not an event object and was skipped.`);
    });
    if (result.events.length === 0) result.warnings.push('No events found.');
    return result;
};

// Whether text typed into the search looks like a tracker request rather than a search, so the
// page can offer to decode it (and keep it out of the URL). True for anything that starts like JSON
// (a POST body, an event or an array of events, even cut off or broken: no search starts with { or [,
// and a broken body must stay out of the URL too; the decoder then says what's wrong with it), and
// for a URL or query string with an event type (e=pv) plus at least one other parameter the cheat
// sheet knows. "dtm", "parameter:e" or a bare "e=pv" stay searches.
export const looksLikeRequest = (input: string): boolean => {
    const text = input.trim();
    if (text.charAt(0) === '{' || text.charAt(0) === '[') return true;
    if (!/(^|[?&\s])e=[a-z]{2,3}(&|#|\s|$)/.test(text)) return false;
    const names = text.match(/(?:^|[?&\s])[A-Za-z_]+(?==)/g) || [];
    return names
        .map(name => name.replace(/^[?&\s]/, ''))
        .some(name => name !== 'e' && getPayloadParameter(name) !== undefined);
};
