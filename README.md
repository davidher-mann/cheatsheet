# Snowplow Tracker Protocol Cheat Sheet

A non-official, searchable cheat sheet of the [Snowplow Tracker Protocol](https://docs.snowplow.io/docs/fundamentals/canonical-event/): the main payload parameters with their type, warehouse column and an example value.

<img src="src/images/cheatsheet.png" alt="Screenshot of the Snowplow Tracker Protocol cheat sheet">

- Search parameters, column names, examples and descriptions; matches are highlighted and opened.
- The search is kept in the URL (`/?q=tr_tt`, `/?q=column:page_url`), so a search can be shared as a link. The page can be added to the browser as a search engine: Firefox offers it from the address bar (`public/opensearch.xml`); in Chrome add it under Settings → Search engine → Site search with the URL `…/?q=%s`.
- Click any value to copy it. An open parameter offers **Copy link**, a link to the page filtered to that parameter (`/?q=parameter:tna`). Press <kbd>/</kbd> to jump to the search, <kbd>Esc</kbd> to clear it.
- **Decode a tracker request** at `/decode`: paste a GET collector URL, a query string or a POST body (`payload_data`, one event or an array of events) and see every field with its title, warehouse column, raw and decoded value, the self-describing event and entities (Base64 `ue_px`/`cx` or JSON `ue_pr`/`co`) with their schema and column names, and warnings for unknown or missing parameters. A request pasted into the search offers to open it there. It runs in the browser, and a payload is never sent anywhere or put in the URL (not even in `?q=`). For schemas from Iglu Central, **Show schema** loads the JSON Schema from [Iglu Central on GitHub](https://github.com/snowplow/iglu-central) on a click, sending only the schema's name; private schemas get no such button.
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

### Iglu Central vendors
`/decode` offers **Show schema** only for vendors that have schemas in Iglu Central, listed in `src/modules/iglu-central-vendors.json`. To refresh the list, run `yarn update-iglu-vendors` and commit the file.

### Link preview image
`public/og-image.png` is the image shown when the site's URL is shared (`og:image` and `twitter:image` in `public/index.html`). It is a screenshot of `public/og-image.html`, taken with a 1200 × 630 viewport. After changing that page, take the screenshot again.
