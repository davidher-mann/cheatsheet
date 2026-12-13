import { base64ToBytes, columnsForSchema, decodeBase64Json, decodePayload, DecodedEvent, looksLikeRequest, utf8Decode } from './decode';

// cx as the JavaScript tracker v4 sends it on GET: URL-safe Base64 without padding
// (the cheat sheet's own example value, the client_side_bot_detection entity).
const CX = 'eyJzY2hlbWEiOiJpZ2x1OmNvbS5zbm93cGxvd2FuYWx5dGljcy5zbm93cGxvdy9jb250ZXh0cy9qc29uc2NoZW1hLzEtMC0wIiwiZGF0YSI6W3sic2NoZW1hIjoiaWdsdTpjb20uc25vd3Bsb3dhbmFseXRpY3Muc25vd3Bsb3cvY2xpZW50X3NpZGVfYm90X2RldGVjdGlvbi9qc29uc2NoZW1hLzEtMC0wIiwiZGF0YSI6eyJib3QiOmZhbHNlLCJraW5kIjpudWxsfX1dfQ';
const UE_PX = 'eyJzY2hlbWEiOiJpZ2x1OmNvbS5zbm93cGxvd2FuYWx5dGljcy5zbm93cGxvdy91bnN0cnVjdF9ldmVudC9qc29uc2NoZW1hLzEtMC0wIiwiZGF0YSI6eyJzY2hlbWEiOiJpZ2x1OmNvbS5zbm93cGxvd2FuYWx5dGljcy5zbm93cGxvdy9saW5rX2NsaWNrL2pzb25zY2hlbWEvMS0wLTEiLCJkYXRhIjp7InRhcmdldFVybCI6Imh0dHBzOi8vc25vd3Bsb3cuaW8ifX19';

// A page view as the JavaScript tracker v4 sends it with GET (parameters in the tracker's order).
const GET_REQUEST = 'https://collector.example.com/i?e=pv'
    + '&url=https%3A%2F%2Fwww.example.com%2Fpricing%3Fplan%3Dpro&page=Pricing%20%7C%20Example'
    + '&refr=https%3A%2F%2Fwww.google.com%2F&tv=js-4.1.0&tna=sp&aid=example-web&p=web&cookie=1'
    + '&cs=UTF-8&lang=de-CH&res=1920x1080&cd=24&tz=Europe%2FZurich&vp=1280x720&ds=1265x3400&vid=3'
    + '&sid=9c65e7f3-8e8e-470d-b243-910b5b300da0&duid=85094061-f702-4b62-a46d-20f7226b4741'
    + `&cx=${CX}&eid=606adff6-9ccc-41f4-8807-db8fdb600df8&dtm=1733990400000&stm=1733990400123`;

const CONTEXTS = {
    schema: 'iglu:com.snowplowanalytics.snowplow/contexts/jsonschema/1-0-0',
    data: [
        { schema: 'iglu:com.snowplowanalytics.snowplow/web_page/jsonschema/1-0-0', data: { id: 'a7f3c1d2-0b1e-4c5d-9e8f-123456789abc' } },
        { schema: 'iglu:com.snowplowanalytics.snowplow/client_side_bot_detection/jsonschema/1-0-0', data: { bot: false, kind: null } },
    ],
};

const COMMON = {
    tv: 'js-4.1.0', tna: 'sp', aid: 'example-web', p: 'web', cookie: '1', cs: 'UTF-8', lang: 'en-US',
    res: '1920x1080', cd: '24', tz: 'Europe/Zurich', vp: '1280x720', ds: '1265x3400', vid: '1',
    sid: '9c65e7f3-8e8e-470d-b243-910b5b300da0', duid: '85094061-f702-4b62-a46d-20f7226b4741',
    url: 'https://www.example.com/', page: 'Home', co: JSON.stringify(CONTEXTS),
};

// A POST batch as the JavaScript tracker v4 sends it (encodeBase64 off: ue_pr and co as JSON strings).
const POST_BODY = JSON.stringify({
    schema: 'iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4',
    data: [
        { e: 'pv', ...COMMON, eid: '606adff6-9ccc-41f4-8807-db8fdb600df8', dtm: '1733990400000', stm: '1733990400500' },
        {
            e: 'ue',
            ue_pr: JSON.stringify({
                schema: 'iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0',
                data: { schema: 'iglu:com.snowplowanalytics.snowplow/link_click/jsonschema/1-0-1', data: { targetUrl: 'https://snowplow.io' } },
            }),
            ...COMMON,
            eid: '2d9e3b8a-5c41-4f7e-b0a6-8f1c2e3d4b5a', dtm: '1733990401000', stm: '1733990401500',
        },
    ],
});

const field = (event: DecodedEvent, name: string) => {
    const found = event.fields.find(f => f.parameter === name);
    if (!found) throw new Error(`no field ${name}`);
    return found;
};

describe('decodePayload: GET request', () => {
    const result = decodePayload(GET_REQUEST);
    const event = result.events[0];

    test('reads one page view without warnings', () => {
        expect(result.format).toBe('GET query string');
        expect(result.events).toHaveLength(1);
        expect(event.event_type).toBe('pv → page_view');
        expect(event.warnings).toEqual([]);
        expect(event.fields.every(f => f.known)).toBe(true);
    });

    test('names each field with its title, column and type', () => {
        expect(field(event, 'tna')).toMatchObject({ title: 'Tracker namespace', column_name: 'name_tracker', type: 'string', value: 'sp' });
        expect(field(event, 'aid')).toMatchObject({ column_name: 'app_id', value: 'example-web' });
        expect(field(event, 'tna').decoded).toBeUndefined();
    });

    test('URL-decodes values and keeps the raw value', () => {
        expect(field(event, 'url')).toMatchObject({
            value: 'https%3A%2F%2Fwww.example.com%2Fpricing%3Fplan%3Dpro',
            decoded: 'https://www.example.com/pricing?plan=pro',
            column_name: 'page_url',
        });
        expect(field(event, 'page').decoded).toBe('Pricing | Example');
        expect(field(event, 'tz').decoded).toBe('Europe/Zurich');
    });

    test('shows timestamps as UTC time and splits sizes into their columns', () => {
        expect(field(event, 'dtm')).toMatchObject({ column_name: 'dvce_created_tstamp', decoded: '2024-12-12T08:00:00.000Z' });
        expect(field(event, 'stm').decoded).toBe('2024-12-12T08:00:00.123Z');
        expect(field(event, 'res').decoded).toEqual({ dvce_screenwidth: 1920, dvce_screenheight: 1080 });
    });

    test('decodes the Base64 entities with their schema and columns', () => {
        expect(field(event, 'cx').decoded).toBe('see entities');
        expect(event.entities).toEqual([{
            schema: 'iglu:com.snowplowanalytics.snowplow/client_side_bot_detection/jsonschema/1-0-0',
            column_name: 'contexts_com_snowplowanalytics_snowplow_client_side_bot_detection_1',
            data: { bot: false, kind: null },
        }]);
    });

    test('accepts a bare query string and a request line', () => {
        const query = GET_REQUEST.slice(GET_REQUEST.indexOf('?') + 1);
        expect(decodePayload(query).events[0]).toEqual(event);
        expect(decodePayload(`GET /i?${query} HTTP/1.1`).events[0]).toEqual(event);
        expect(decodePayload(`GET /collect;v=1/i?${query} HTTP/1.1\nHost: collector.example.com`).events[0]).toEqual(event);
        expect(decodePayload(`"${GET_REQUEST}"`).events[0]).toEqual(event);
    });

    test('keeps parameters after an unencoded space in a query string', () => {
        const decoded = decodePayload('e=pv&page=Pricing | Example&aid=web&tv=js-4.1.0&eid=1&p=web').events[0];
        expect(decoded.warnings).toEqual([]);
        expect(field(decoded, 'page').value).toBe('Pricing | Example');
        expect(field(decoded, 'aid').value).toBe('web');
    });

    test('decodes ue_px into the self-describing event', () => {
        const ue = decodePayload(`e=ue&ue_px=${UE_PX}&eid=1&aid=a&p=web&tv=js-4.1.0`).events[0];
        expect(ue.warnings).toEqual([]);
        expect(ue.event_type).toBe('ue → unstruct');
        expect(ue.self_describing_event).toEqual({
            schema: 'iglu:com.snowplowanalytics.snowplow/link_click/jsonschema/1-0-1',
            column_name: 'unstruct_event_com_snowplowanalytics_snowplow_link_click_1',
            data: { targetUrl: 'https://snowplow.io' },
        });
    });
});

describe('decodePayload: POST batch', () => {
    const result = decodePayload(POST_BODY);

    test('reads both events of the batch', () => {
        expect(result.format).toBe('POST body (payload_data)');
        expect(result.payload_schema).toBe('iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4');
        expect(result.warnings).toEqual([]);
        expect(result.events.map(e => e.event_type)).toEqual(['pv → page_view', 'ue → unstruct']);
        result.events.forEach(e => expect(e.warnings).toEqual([]));
    });

    test('takes POST values as sent, without URL-decoding', () => {
        const pv = result.events[0];
        expect(field(pv, 'url')).toMatchObject({ value: 'https://www.example.com/', column_name: 'page_url' });
        expect(field(pv, 'url').decoded).toBeUndefined();
        expect(field(pv, 'tz').decoded).toBeUndefined();
    });

    test('parses co and ue_pr JSON', () => {
        const [pv, ue] = result.events;
        expect(pv.entities!.map(e => e.column_name)).toEqual([
            'contexts_com_snowplowanalytics_snowplow_web_page_1',
            'contexts_com_snowplowanalytics_snowplow_client_side_bot_detection_1',
        ]);
        expect(ue.self_describing_event).toMatchObject({
            schema: 'iglu:com.snowplowanalytics.snowplow/link_click/jsonschema/1-0-1',
            column_name: 'unstruct_event_com_snowplowanalytics_snowplow_link_click_1',
            data: { targetUrl: 'https://snowplow.io' },
        });
        expect(field(ue, 'ue_pr').decoded).toBe('see self_describing_event');
    });

    test('accepts one event object and an array of events', () => {
        const events = JSON.parse(POST_BODY).data;
        expect(decodePayload(JSON.stringify(events[0])).format).toBe('event object');
        const array = decodePayload(JSON.stringify(events));
        expect(array.format).toBe('array of events');
        expect(array.events).toEqual(result.events);
    });

    test('warns about a body without the payload_data schema', () => {
        const odd = decodePayload(JSON.stringify({ data: [{ e: 'pv' }, 'x'] }));
        expect(odd.warnings).toContain('Item 2 is not an event object and was skipped.');
        expect(odd.warnings.some(w => w.indexOf('payload_data') !== -1)).toBe(true);
    });

    test('warns when a payload_data POST body has a non-array data property or non-string field values', () => {
        const badData = decodePayload(JSON.stringify({
            schema: 'iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4',
            data: { e: 'pv' },
        }));
        expect(badData.format).toBe('POST body (payload_data)');
        expect(badData.warnings).toContain('A POST body must have a "data" array of event objects.');

        const badTypes = decodePayload(JSON.stringify({
            schema: 'iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4',
            data: [{
                e: 'ue', eid: '1', aid: 'a', p: 'web', tv: '1',
                dtm: 1733990400000,
                url: null,
                ue_px: {
                    schema: 'iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0',
                    data: { schema: 'iglu:com.acme/click/jsonschema/1-0-0', data: { id: 1 } },
                },
            }],
        })).events[0];
        expect(badTypes.warnings).toContain('dtm: payload_data values must be strings (got number).');
        expect(badTypes.warnings).toContain('url: payload_data values must be strings (got null).');
        expect(badTypes.warnings).toContain('ue_px is a Base64 parameter, but received a JSON object instead of a Base64 string.');
    });

    test('extracts a JSON POST body from a raw HTTP request', () => {
        const rawHttp = `POST /com.snowplowanalytics.snowplow/tp2 HTTP/1.1\r\nContent-Type: application/json\r\n\r\n${POST_BODY}`;
        const parsed = decodePayload(rawHttp);
        expect(parsed.format).toBe('POST body (payload_data)');
        expect(parsed.events).toHaveLength(2);
    });
});

describe('decodePayload: warnings', () => {
    test('flags unknown parameters and missing required ones, per event type', () => {
        const event = decodePayload('e=se&se_ca=shop&foo=1&tv=js-4.1.0').events[0];
        expect(field(event, 'foo').known).toBe(false);
        expect(event.warnings.some(w => w.startsWith('foo is not in the cheat sheet'))).toBe(true);
        const missing = event.warnings.filter(w => w.startsWith('Missing required'));
        expect(missing).toEqual([
            'Missing required parameter eid (Event ID).',
            'Missing required parameter aid (Application ID).',
            'Missing required parameter p (Platform).',
            'Missing required parameter se_ac (Event action) for e=se.',
        ]);
    });

    test('flags e=ue without properties, ue_px/ue_pr on other events, duplicates, and values outside the allowed list', () => {
        const ue = decodePayload('e=ue&eid=1&aid=a&p=web&tv=1').events[0];
        expect(ue.warnings).toEqual(['e=ue needs the event properties: ue_px or ue_pr is missing.']);
        const odd = decodePayload('e=xx&eid=1&aid=a&p=tablet&tv=1').events[0];
        expect(odd.warnings).toEqual([
            'e=xx is not one of the allowed values: ue, pv, pp, tr, ti, se.',
            'p=tablet is not one of the allowed values: web, mob, pc, srv, app, tv, cnsl, iot, headset.',
        ]);
        const wrongEvent = decodePayload(`e=pv&ue_px=${UE_PX}&tv=1&tv=2&eid=1&aid=a&p=web`).events[0];
        expect(wrongEvent.warnings).toContain('tv is sent more than once.');
        expect(wrongEvent.warnings).toContain('ue_px / ue_pr is only read for e=ue, but e=pv.');
        const both = decodePayload(`e=ue&ue_px=${UE_PX}&ue_pr=${encodeURIComponent('{"schema":"iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0","data":{"schema":"iglu:com.acme/x/jsonschema/1-0-0","data":{}}}')}&cx=${CX}&co=${encodeURIComponent(JSON.stringify(CONTEXTS))}&eid=1&aid=a&p=web&tv=1`).events[0];
        expect(both.warnings).toContain('Both ue_px and ue_pr are sent: send only one.');
        expect(both.warnings).toContain('Both cx and co are sent: send only one.');
    });

    test('validates envelope schemas, Iglu URIs, and missing data in self-describing JSON', () => {
        const badEnvelope = decodePayload(
            `e=ue&eid=1&aid=a&p=web&tv=1&ue_pr=${encodeURIComponent(JSON.stringify({ data: { schema: 'not-a-uri' } }))}`
            + `&co=${encodeURIComponent(JSON.stringify({ data: [{ schema: 'bad-entity-uri' }] }))}`,
        ).events[0];
        expect(badEnvelope.warnings).toContain('ue_pr: expected outer schema iglu:com.snowplowanalytics.snowplow/unstruct_event/jsonschema/1-0-0.');
        expect(badEnvelope.warnings).toContain('ue_pr: "not-a-uri" is not a valid Iglu schema URI.');
        expect(badEnvelope.warnings).toContain('ue_pr: self-describing event has no data.');
        expect(badEnvelope.warnings).toContain('co: expected outer schema iglu:com.snowplowanalytics.snowplow/contexts/jsonschema/1-0-0.');
        expect(badEnvelope.warnings).toContain('co: entity 1 schema "bad-entity-uri" is not a valid Iglu URI.');
        expect(badEnvelope.warnings).toContain('co: entity 1 has no data.');
    });

    test('does not mark failed ue_pr/co values with a section pointer', () => {
        const event = decodePayload('e=ue&ue_pr=see%20self_describing_event&co=see%20entities&eid=1&aid=a&p=web&tv=1').events[0];
        expect(field(event, 'ue_pr').section).toBeUndefined();
        expect(field(event, 'co').section).toBeUndefined();
    });

    test('keeps going when a value does not decode', () => {
        const event = decodePayload('e=pv&cx=***&co={broken&url=%E0%A4%A&eid=1&aid=a&p=web&tv=1').events[0];
        expect(event.fields).toHaveLength(8);
        expect(event.warnings.some(w => w.startsWith('cx: could not decode the Base64 JSON'))).toBe(true);
        expect(event.warnings.some(w => w.startsWith('co: could not decode the JSON'))).toBe(true);
        expect(event.warnings.some(w => w.startsWith('url: the value could not be URL-decoded'))).toBe(true);
    });

    test('refuses input that is no request at all', () => {
        expect(() => decodePayload('  ')).toThrow('input is empty');
        expect(() => decodePayload('hello world')).toThrow('neither a query string');
        expect(() => decodePayload('{"e": "pv"')).toThrow('not valid JSON');
        expect(() => decodePayload('42')).toThrow('neither a query string');
    });
});

describe('Base64', () => {
    test('decodes URL-safe and standard Base64, with or without padding, as UTF-8', () => {
        expect(decodeBase64Json('eyJhIjoiw7wifQ')).toEqual({ a: 'ü' });
        expect(decodeBase64Json('eyJhIjoiPj4-In0')).toEqual({ a: '>>>' });
        expect(decodeBase64Json('eyJhIjoiPj4+In0=')).toEqual({ a: '>>>' });
        expect(utf8Decode([0xf0, 0x9f, 0x9a, 0x80])).toBe('🚀');
        expect(() => base64ToBytes('a')).toThrow('not valid Base64');
        // Overlong encodings, UTF-16 surrogates and code points above U+10FFFF are invalid UTF-8.
        expect(() => utf8Decode([0xe0, 0x80, 0xaf])).toThrow('not valid UTF-8');
        expect(() => utf8Decode([0xf0, 0x80, 0x80, 0xaf])).toThrow('not valid UTF-8');
        expect(() => utf8Decode([0xed, 0xa0, 0x80])).toThrow('not valid UTF-8');
        expect(() => utf8Decode([0xf4, 0x90, 0x80, 0x80])).toThrow('not valid UTF-8');
    });

    test('treats prototype names as plain parameter names', () => {
        const event = decodePayload('e=toString&toString=1&constructor=2&eid=1&aid=a&p=web&tv=1').events[0];
        expect(event.event_type).toBe('toString');
        expect(event.warnings.some(w => w.indexOf('more than once') !== -1)).toBe(false);
        expect(field(event, 'constructor').known).toBe(false);
    });

    test('keeps a literal + of standard Base64 in a GET value', () => {
        const event = decodePayload('e=pv&cx=eyJhIjoiPj4+In0=').events[0];
        expect(field(event, 'cx').decoded).toEqual({ a: '>>>' });
    });

    test('names columns after vendor, snake_case name and version', () => {
        expect(columnsForSchema('contexts', 'iglu:com.acme/myEvent-v2/jsonschema/3-1-0')).toEqual({
            column_name: 'contexts_com_acme_my_event_v2_3',
        });
        expect(columnsForSchema('unstruct_event', 'iglu:com.acme/HTTPRequest/jsonschema/1-0-0')).toEqual({
            column_name: 'unstruct_event_com_acme_http_request_1',
        });
        expect(columnsForSchema('contexts', 'not a schema')).toEqual({});
    });
});

describe('looksLikeRequest', () => {
    test('is true for a collector URL, a query string, a request line and JSON bodies', () => {
        expect(looksLikeRequest(GET_REQUEST)).toBe(true);
        expect(looksLikeRequest(GET_REQUEST.slice(GET_REQUEST.indexOf('?') + 1))).toBe(true);
        expect(looksLikeRequest('GET /i?e=pv&tv=js-4.1.0 HTTP/1.1')).toBe(true);
        expect(looksLikeRequest('POST /com.snowplowanalytics.snowplow/tp2 HTTP/1.1')).toBe(true);
        expect(looksLikeRequest('e=ue&ue_px=abc')).toBe(true);
        expect(looksLikeRequest('  https://c.example.com/i?aid=web&e=se&se_ca=shop  ')).toBe(true);
        // Broken/partial GET requests (missing or invalid e=, or quoted) stay out of ?q= too.
        expect(looksLikeRequest('https://collector.example.com/i?aid=web&duid=85094061-f702-4b62-a46d-20f7226b4741')).toBe(true);
        expect(looksLikeRequest('aid=web&duid=85094061-f702-4b62-a46d-20f7226b4741')).toBe(true);
        expect(looksLikeRequest('e=pageview&tv=1')).toBe(true);
        expect(looksLikeRequest('"https://collector.example.com/i?aid=web&duid=123&e=pv"')).toBe(true);
        expect(looksLikeRequest(POST_BODY)).toBe(true);
        expect(looksLikeRequest('{"e": "pv"}')).toBe(true);
        expect(looksLikeRequest('[{"e": "pv"}]')).toBe(true);
        // Cut off or broken JSON too: it would otherwise be searched, and so written to the URL.
        expect(looksLikeRequest('{"schema": "iglu:com.snowplowanalytics.snowplow/payload_data/jsonschema/1-0-4", "data": [{"e": "pv", "duid": "85')).toBe(true);
        expect(looksLikeRequest('[unclosed')).toBe(true);
    });

    test('stays false for searches', () => {
        ['', 'dtm', 'e', 'parameter:e', 'parameter:url', 'column:page_url', 'timestamp',
            'https://snowplow.io', 'e=pv', 'e=pv&e=pv', 'e=pv&foo=1', 'x=pv&tv=1', 'se=pv&tv=1']
            .forEach(text => expect([text, looksLikeRequest(text)]).toEqual([text, false]));
    });
});
