// The MCP server at /mcp: Streamable HTTP transport, stateless, JSON responses only (no sessions,
// no SSE stream). Read-only and without auth: every tool answers from the bundled cheat sheet.
// Spec: https://modelcontextprotocol.io/specification/2025-06-18/basic/transports
//
// It works on plain values (method, body text → status, headers, body) rather than on
// Request/Response, so Jest can test it without fetch globals; worker/index.ts adapts it.

import { CATEGORIES, findParameter, Parameter, searchParameters } from './data';
import { decodePayload } from './decode';

export const SERVER_NAME = 'snowplow-tracker-protocol-cheatsheet';
export const SERVER_VERSION = '1.0.0';

// Newest first. A client asking for one of these gets it; any other gets the newest.
export const PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

const MAX_BODY_CHARS = 1000000;

const INSTRUCTIONS = 'Unofficial community cheat sheet of the Snowplow Tracker Protocol: the payload '
    + 'parameters a tracker sends to the collector, with each one\'s title, type, warehouse column and '
    + 'docs link. Use lookup_parameter for one name (e.g. tna, se_ac, pp_mix, or a column such as '
    + 'name_tracker), search_parameters for free text, list_categories for an overview, and '
    + 'decode_payload to turn a raw tracker request (GET URL or query string, or POST JSON body) into '
    + 'named fields. Not affiliated with Snowplow; where this differs from the official docs '
    + '(https://docs.snowplow.io), the docs are right.';

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

export const TOOLS = [
    {
        name: 'lookup_parameter',
        title: 'Look up a tracker parameter',
        description: 'One Snowplow Tracker Protocol parameter by its exact payload name (e.g. "tna", '
            + '"se_ac", "pp_mix", "ue_px"), or by its warehouse column (e.g. "name_tracker"): title, '
            + 'description, type, column_name, example value, allowed values, whether it is required, '
            + 'and the docs link. Suggests close matches when the name is unknown.',
        inputSchema: {
            type: 'object',
            properties: { name: { type: 'string', description: 'Parameter name as sent by the tracker, or a column name.' } },
            required: ['name'],
        },
        annotations: { title: 'Look up a tracker parameter', ...READ_ONLY },
    },
    {
        name: 'search_parameters',
        title: 'Search tracker parameters',
        description: 'Search the cheat sheet by parameter name, warehouse column, title or description '
            + '(case-insensitive substring), best matches first. E.g. "timestamp", "session", "page_url".',
        inputSchema: {
            type: 'object',
            properties: {
                query: { type: 'string', description: 'Text to search for.' },
                limit: { type: 'integer', minimum: 1, maximum: 50, description: 'Most results to return (default 10).' },
            },
            required: ['query'],
        },
        annotations: { title: 'Search tracker parameters', ...READ_ONLY },
    },
    {
        name: 'list_categories',
        title: 'List parameter categories',
        description: 'Every category of the cheat sheet (event, application, timestamp, user, web, page '
            + 'ping, structured event, legacy ecommerce …) with its docs link, notes and parameter names.',
        inputSchema: { type: 'object', properties: {} },
        annotations: { title: 'List parameter categories', ...READ_ONLY },
    },
    {
        name: 'decode_payload',
        title: 'Decode a tracker request',
        description: 'Decode a raw Snowplow tracker request into named fields. Input: a GET collector '
            + 'URL or its query string (e.g. "https://collector.example.com/i?e=pv&tv=js-4.1.0&…"), a '
            + 'POST body ({"schema":"iglu:…/payload_data/…","data":[{…},…]}), one event object or an '
            + 'array of events. Returns for each event and field: title, warehouse column, type, value '
            + 'and decoded value (URL-decoding, ue_px/cx URL-safe Base64, ue_pr/co JSON, timestamps as '
            + 'ISO time), the self-describing event and entities with their schema and column, and '
            + 'warnings for unknown parameters, missing required ones and values that do not decode.',
        inputSchema: {
            type: 'object',
            properties: { input: { type: 'string', description: 'The request URL, query string or JSON body, as captured.' } },
            required: ['input'],
        },
        annotations: { title: 'Decode a tracker request', ...READ_ONLY },
    },
];

const parameterJson = (p: Parameter) => ({
    parameter: p.parameter,
    title: p.title,
    category: p.category,
    description: p.description,
    ...(p.header ? { header: true } : {}),
    required: p.required,
    ...(p.requiredFor ? { required_for: `e=${p.requiredFor}` } : {}),
    ...(p.type ? { type: p.type } : {}),
    ...(p.columnName ? { column_name: p.columnName } : {}),
    ...(p.exampleValue ? { example_value: p.exampleValue } : {}),
    ...(p.allowedValues ? { allowed_values: p.allowedValues } : {}),
    ...(p.storedAs ? { stored_as: p.storedAs } : {}),
    docs: p.docs,
});

const searchJson = (p: Parameter) => ({
    parameter: p.parameter,
    title: p.title,
    ...(p.columnName ? { column_name: p.columnName } : {}),
    category: p.category,
    description: p.description,
});

const stringArg = (args: { [key: string]: unknown }, key: string): string => {
    const value = args[key];
    if (typeof value !== 'string' || !value.trim()) throw new Error(`"${key}" must be a non-empty string.`);
    return value;
};

const runTool = (name: string, args: { [key: string]: unknown }): unknown => {
    switch (name) {
        case 'lookup_parameter': {
            const wanted = stringArg(args, 'name');
            const found = findParameter(wanted);
            if (found) return parameterJson(found);
            return {
                found: false,
                message: `No parameter named "${wanted.trim()}" in the cheat sheet.`,
                suggestions: searchParameters(wanted, 5).map(searchJson),
            };
        }
        case 'search_parameters': {
            const query = stringArg(args, 'query');
            const limit = typeof args.limit === 'number' && args.limit >= 1 ? Math.min(Math.floor(args.limit), 50) : 10;
            const results = searchParameters(query, limit);
            return { query, count: results.length, results: results.map(searchJson) };
        }
        case 'list_categories':
            return { categories: CATEGORIES };
        case 'decode_payload':
            return decodePayload(stringArg(args, 'input'));
        default:
            return undefined;
    }
};

export type LogFn = (entry: { [key: string]: unknown }) => void;

// One line per call in Workers Logs (wrangler.jsonc turns on observability). Never the payload.
export const consoleLog: LogFn = entry => console.log(JSON.stringify(entry));

type JsonRpcId = string | number | null;
type JsonRpcResponse = { jsonrpc: '2.0'; id: JsonRpcId; result?: unknown; error?: { code: number; message: string } };

const result = (id: JsonRpcId, value: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result: value });
const error = (id: JsonRpcId, code: number, message: string): JsonRpcResponse => ({ jsonrpc: '2.0', id, error: { code, message } });

const isObject = (v: unknown): v is { [key: string]: unknown } =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

const callTool = (id: JsonRpcId, params: { [key: string]: unknown }, log: LogFn): JsonRpcResponse => {
    const name = params.name;
    const args = isObject(params.arguments) ? params.arguments : {};
    if (typeof name !== 'string' || !TOOLS.some(t => t.name === name)) {
        return error(id, -32602, `Unknown tool: ${String(name)}`);
    }
    const started = Date.now();
    const inputChars = JSON.stringify(args).length;
    try {
        const output = runTool(name, args);
        log({ event: 'mcp_tool_call', tool: name, ok: true, ms: Date.now() - started, input_chars: inputChars });
        return result(id, { content: [{ type: 'text', text: JSON.stringify(output, null, 2) }] });
    } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        // Not the message: a JSON parse error can quote the input.
        log({ event: 'mcp_tool_call', tool: name, ok: false, ms: Date.now() - started, input_chars: inputChars });
        return result(id, { content: [{ type: 'text', text: `Error: ${message}` }], isError: true });
    }
};

// One JSON-RPC message → its response, or null for a notification or a response.
export const handleMessage = (message: unknown, log: LogFn = consoleLog): JsonRpcResponse | null => {
    if (!isObject(message)) return error(null, -32600, 'Invalid Request');
    const hasId = Object.prototype.hasOwnProperty.call(message, 'id');
    const id = (hasId ? message.id : null) as JsonRpcId;
    if (typeof message.method !== 'string') {
        // A client's response to a server request (we send none): nothing to answer.
        if (hasId && (message.result !== undefined || message.error !== undefined)) return null;
        return error(id, -32600, 'Invalid Request');
    }
    if (!hasId) return null; // notifications/initialized, notifications/cancelled …
    const params = isObject(message.params) ? message.params : {};

    switch (message.method) {
        case 'initialize': {
            const requested = params.protocolVersion;
            const protocolVersion = typeof requested === 'string' && PROTOCOL_VERSIONS.indexOf(requested) !== -1
                ? requested
                : PROTOCOL_VERSIONS[0];
            const client = isObject(params.clientInfo) ? params.clientInfo : {};
            log({ event: 'mcp_initialize', client: client.name, client_version: client.version, protocol: protocolVersion });
            return result(id, {
                protocolVersion,
                capabilities: { tools: { listChanged: false } },
                serverInfo: { name: SERVER_NAME, title: 'Tracker Protocol Cheat Sheet for Snowplow', version: SERVER_VERSION },
                instructions: INSTRUCTIONS,
            });
        }
        case 'ping':
            return result(id, {});
        case 'tools/list':
            return result(id, { tools: TOOLS });
        case 'tools/call':
            return callTool(id, params, log);
        default:
            return error(id, -32601, `Method not found: ${message.method}`);
    }
};

export interface HttpResult {
    status: number;
    headers: { [name: string]: string };
    body: string | null;
}

export const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
    'Access-Control-Expose-Headers': 'Mcp-Session-Id',
};

const json = (status: number, body: unknown): HttpResult => ({
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
});

const HELP = 'This is an MCP server (Streamable HTTP), not a web page. Add it to an MCP client, e.g.\n'
    + '  claude mcp add --transport http snowplow-cheatsheet <this URL>\n'
    + 'Tools: lookup_parameter, search_parameters, list_categories, decode_payload.\n';

// An HTTP request to /mcp → the response. body is read only for POST.
export const handleMcpHttp = (method: string, body: string, log: LogFn = consoleLog): HttpResult => {
    if (method === 'OPTIONS') {
        return { status: 204, headers: { ...CORS_HEADERS, 'Access-Control-Max-Age': '86400' }, body: null };
    }
    if (method !== 'POST') {
        // No SSE stream and no sessions: the spec's answer to GET (and DELETE) is 405.
        return {
            status: 405,
            headers: { ...CORS_HEADERS, Allow: 'POST, OPTIONS', 'Content-Type': 'text/plain; charset=utf-8' },
            body: HELP,
        };
    }
    if (body.length > MAX_BODY_CHARS) return json(413, error(null, -32600, 'Request too large'));

    let parsed: unknown;
    try {
        parsed = JSON.parse(body);
    } catch (e) {
        return json(400, error(null, -32700, 'Parse error'));
    }

    if (Array.isArray(parsed)) {
        // Batches were in protocol 2025-03-26; answering them costs nothing.
        if (parsed.length === 0) return json(400, error(null, -32600, 'Invalid Request'));
        const responses = parsed.map(m => handleMessage(m, log)).filter((r): r is JsonRpcResponse => r !== null);
        return responses.length ? json(200, responses) : { status: 202, headers: { ...CORS_HEADERS }, body: null };
    }
    const response = handleMessage(parsed, log);
    return response ? json(200, response) : { status: 202, headers: { ...CORS_HEADERS }, body: null };
};
