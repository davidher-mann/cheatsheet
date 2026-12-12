import cheatsheet from '../modules/cheatsheet.json';
import { handleMcpHttp, handleMessage, LogFn, PROTOCOL_VERSIONS } from './server';

const silent: LogFn = () => undefined;

const post = (message: unknown, log: LogFn = silent) => handleMcpHttp('POST', JSON.stringify(message), log);

const rpc = (method: string, params?: unknown, id: number | string = 1) => {
    const response = post({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) });
    expect(response.status).toBe(200);
    expect(response.headers['Content-Type']).toBe('application/json');
    return JSON.parse(response.body as string);
};

// tools/call → the tool's JSON output (the text content parsed).
const call = (name: string, args: unknown) => {
    const response = rpc('tools/call', { name, arguments: args });
    expect(response.result.isError).toBeUndefined();
    return JSON.parse(response.result.content[0].text);
};

describe('MCP handshake', () => {
    test('initialize answers with the requested protocol version and the tools capability', () => {
        const response = rpc('initialize', {
            protocolVersion: '2025-06-18',
            capabilities: {},
            clientInfo: { name: 'claude-code', version: '2.0.0' },
        });
        expect(response).toMatchObject({ jsonrpc: '2.0', id: 1 });
        expect(response.result.protocolVersion).toBe('2025-06-18');
        expect(response.result.capabilities).toEqual({ tools: { listChanged: false } });
        expect(response.result.serverInfo.name).toBe('snowplow-tracker-protocol-cheatsheet');
        expect(response.result.instructions).toMatch(/decode_payload/);
    });

    test('initialize offers the newest version for an unknown one', () => {
        expect(rpc('initialize', { protocolVersion: '1999-01-01' }).result.protocolVersion).toBe(PROTOCOL_VERSIONS[0]);
    });

    test('notifications get 202 without a body', () => {
        const response = post({ jsonrpc: '2.0', method: 'notifications/initialized' });
        expect(response.status).toBe(202);
        expect(response.body).toBeNull();
    });

    test('ping answers an empty result', () => {
        expect(rpc('ping', undefined, 'abc')).toEqual({ jsonrpc: '2.0', id: 'abc', result: {} });
    });

    test('tools/list lists the four read-only tools with input schemas', () => {
        const { tools } = rpc('tools/list').result;
        expect(tools.map((t: { name: string }) => t.name)).toEqual(
            ['lookup_parameter', 'search_parameters', 'list_categories', 'decode_payload']);
        tools.forEach((t: { inputSchema: { type: string }; annotations: { readOnlyHint: boolean } }) => {
            expect(t.inputSchema.type).toBe('object');
            expect(t.annotations.readOnlyHint).toBe(true);
        });
    });
});

describe('tools', () => {
    test('lookup_parameter finds a parameter by name or by column', () => {
        const tna = call('lookup_parameter', { name: 'tna' });
        expect(tna).toMatchObject({
            parameter: 'tna', title: 'Tracker namespace', column_name: 'name_tracker',
            category: 'Application parameters', required: false, type: 'string',
        });
        expect(tna.docs).toMatch(/^https:\/\/docs\.snowplow\.io\//);
        expect(call('lookup_parameter', { name: 'name_tracker' }).parameter).toBe('tna');
        expect(call('lookup_parameter', { name: 'dvce_screenheight' }).parameter).toBe('res');
        expect(call('lookup_parameter', { name: 'se_ac' })).toMatchObject({ required: true, required_for: 'e=se' });
        expect(call('lookup_parameter', { name: 'e' }).stored_as).toMatch(/pv → page_view/);
    });

    test('lookup_parameter tells the cookie parameter from the Cookie header', () => {
        expect(call('lookup_parameter', { name: 'cookie' }).column_name).toBe('br_cookies');
        expect(call('lookup_parameter', { name: 'Cookie' })).toMatchObject({ parameter: 'Cookie', header: true });
        expect(call('lookup_parameter', { name: 'sp-anonymous' }).parameter).toBe('SP-Anonymous');
    });

    test('lookup_parameter suggests close matches for an unknown name', () => {
        const missing = call('lookup_parameter', { name: 'pp_mi' });
        expect(missing.found).toBe(false);
        expect(missing.suggestions.map((s: { parameter: string }) => s.parameter)).toEqual(
            expect.arrayContaining(['pp_mix', 'pp_miy']));
    });

    test('search_parameters ranks names first and honours the limit', () => {
        const timestamps = call('search_parameters', { query: 'timestamp' });
        expect(timestamps.results.map((r: { parameter: string }) => r.parameter)).toEqual(
            expect.arrayContaining(['dtm', 'stm', 'ttm']));
        expect(call('search_parameters', { query: 'se_', limit: 2 }).results.map((r: { parameter: string }) => r.parameter))
            .toEqual(['se_ca', 'se_ac']);
        expect(call('search_parameters', { query: 'page_url' }).results[0].parameter).toBe('url');
    });

    test('list_categories lists every category with its parameters', () => {
        const { categories } = call('list_categories', {});
        expect(categories).toHaveLength(cheatsheet.length);
        expect(categories[0]).toMatchObject({ title: 'Event parameters', parameters: ['e', 'eid'] });
    });

    test('decode_payload decodes a request', () => {
        const decoded = call('decode_payload', { input: 'e=pv&url=https%3A%2F%2Fa.example%2F&eid=1&aid=a&p=web&tv=js-4.1.0' });
        expect(decoded.format).toBe('GET query string');
        expect(decoded.events[0].fields[1]).toMatchObject({ parameter: 'url', column_name: 'page_url', decoded: 'https://a.example/' });
    });

    test('a tool that cannot run returns isError with the reason', () => {
        const response = rpc('tools/call', { name: 'decode_payload', arguments: { input: 'not a request' } });
        expect(response.result.isError).toBe(true);
        expect(response.result.content[0].text).toMatch(/^Error: input is neither/);
        expect(rpc('tools/call', { name: 'lookup_parameter', arguments: {} }).result.isError).toBe(true);
    });
});

describe('JSON-RPC errors', () => {
    test('unknown tool and unknown method', () => {
        expect(rpc('tools/call', { name: 'drop_tables' }).error.code).toBe(-32602);
        expect(rpc('resources/list').error.code).toBe(-32601);
    });

    test('invalid JSON is a parse error', () => {
        const response = handleMcpHttp('POST', '{nope', silent);
        expect(response.status).toBe(400);
        expect(JSON.parse(response.body as string).error.code).toBe(-32700);
    });

    test('a message without a method is an invalid request; a client response is ignored', () => {
        expect(handleMessage({ jsonrpc: '2.0', id: 3 }, silent)).toMatchObject({ id: 3, error: { code: -32600 } });
        expect(handleMessage({ jsonrpc: '2.0', id: 3, result: {} }, silent)).toBeNull();
    });

    test('a batch answers each request and skips notifications', () => {
        const response = post([
            { jsonrpc: '2.0', method: 'notifications/initialized' },
            { jsonrpc: '2.0', id: 1, method: 'ping' },
            { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        ]);
        const body = JSON.parse(response.body as string);
        expect(body.map((r: { id: number }) => r.id)).toEqual([1, 2]);
    });
});

describe('HTTP', () => {
    test('GET and DELETE get 405 with Allow, since there is no SSE stream', () => {
        ['GET', 'DELETE'].forEach(method => {
            const response = handleMcpHttp(method, '', silent);
            expect(response.status).toBe(405);
            expect(response.headers.Allow).toBe('POST, OPTIONS');
            expect(response.body).toMatch(/claude mcp add --transport http/);
        });
    });

    test('OPTIONS answers the CORS preflight', () => {
        const response = handleMcpHttp('OPTIONS', '', silent);
        expect(response.status).toBe(204);
        expect(response.headers['Access-Control-Allow-Origin']).toBe('*');
        expect(response.headers['Access-Control-Allow-Headers']).toMatch(/Mcp-Protocol-Version/);
    });

    test('every response allows any origin', () => {
        expect(post({ jsonrpc: '2.0', id: 1, method: 'ping' }).headers['Access-Control-Allow-Origin']).toBe('*');
    });
});

describe('logging', () => {
    test('logs each tool call and the client, never the payload', () => {
        const entries: { [key: string]: unknown }[] = [];
        const log = (entry: { [key: string]: unknown }) => { entries.push(entry); };
        post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-code', version: '2.0.0' } } }, log);
        post({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'decode_payload', arguments: { input: 'e=pv&uid=secret-user' } } }, log);
        post({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'decode_payload', arguments: { input: 'oops' } } }, log);
        expect(entries[0]).toMatchObject({ event: 'mcp_initialize', client: 'claude-code', client_version: '2.0.0' });
        expect(entries[1]).toMatchObject({ event: 'mcp_tool_call', tool: 'decode_payload', ok: true });
        expect(entries[2]).toMatchObject({ event: 'mcp_tool_call', tool: 'decode_payload', ok: false });
        expect(JSON.stringify(entries)).not.toMatch(/secret-user|oops/);
    });
});
