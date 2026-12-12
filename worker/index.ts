// The Worker in front of the cheat sheet. wrangler.jsonc sends only /mcp here
// (assets.run_worker_first); every other path is served from build/ as static assets,
// exactly as before this Worker existed.

import { handleMcpHttp } from '../src/mcp/server';

interface Env {
    ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
    async fetch(request: Request, env: Env): Promise<Response> {
        const { pathname } = new URL(request.url);
        if (pathname === '/mcp' || pathname === '/mcp/') {
            const body = request.method === 'POST' ? await request.text() : '';
            const { status, headers, body: responseBody } = handleMcpHttp(request.method, body);
            return new Response(responseBody, { status, headers });
        }
        return env.ASSETS.fetch(request);
    },
};
