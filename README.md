# Snowplow Tracker Protocol Cheat Sheet

A non-official, searchable cheat sheet of the [Snowplow Tracker Protocol](https://docs.snowplow.io/docs/fundamentals/canonical-event/): the main payload parameters with their type, warehouse column and an example value.

<img src="src/images/cheatsheet.png" alt="Screenshot of the Snowplow Tracker Protocol cheat sheet">

- Search parameters, column names, examples and descriptions; matches are highlighted and opened.
- Click any value to copy it. Press <kbd>/</kbd> to jump to the search, <kbd>Esc</kbd> to clear it.
- Light and dark mode.

Built with React, TypeScript and Tailwind CSS, based on the [Tailwind Components cheat sheet](https://github.com/tailwindcomponents/cheatsheet).

## Project setup
```
yarn install
```

### Compiles and hot-reloads for development
```
yarn start
```

### Compiles and minifies for production
```
yarn build
```

### For AI agents and scripts
`yarn build` also writes machine-readable copies of the cheat sheet (see `scripts/build-llms.js`):

- `/llms.txt`: a short index in the [llms.txt](https://llmstxt.org) format
- `/llms-full.txt`: every parameter as Markdown
- `/cheatsheet.json`: the data the page is built from

`public/_headers` lets any site fetch them (CORS).

### MCP server
`/mcp` is a remote [MCP](https://modelcontextprotocol.io) server (Streamable HTTP, no auth, read-only, stores nothing) for AI agents such as Claude Code, Claude.ai and Cursor. Its tools answer from the same `src/modules/cheatsheet.json` as the page:

- `lookup_parameter(name)`: one parameter by its payload name (`tna`, `se_ac`, `pp_mix` …) or warehouse column (`name_tracker`), with all its fields and the docs link
- `search_parameters(query, limit?)`: search names, columns, titles and descriptions
- `list_categories()`: every category with its parameters
- `decode_payload(input)`: a raw tracker request (GET collector URL or query string, POST body `{schema, data: […]}`, one event or an array of events) → each field's title, column, type, value and decoded value. It URL-decodes values, decodes `ue_px` / `cx` (URL-safe Base64) and `ue_pr` / `co` (JSON), names the column of each self-describing event and entity, and warns about unknown parameters and missing required ones.

Add it to Claude Code (replace the host with the site's own):
```
claude mcp add --transport http snowplow-cheatsheet https://<cheat-sheet-host>/mcp
```

In Claude.ai: Settings → Connectors → Add custom connector, with the same URL. Cursor and other clients take the URL as a remote (`"url"`) MCP server.

How it runs: `wrangler.jsonc` sends only `/mcp` to the Worker in `worker/index.ts` (`assets.run_worker_first`); every other path is served from `build/` as static files, as before. The server code is in `src/mcp/` (tested with `yarn test`). Each tool call writes one log line (tool, time, input size, never the input) to Workers Logs.
