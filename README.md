# Snowplow Tracker Protocol Cheat Sheet

A non-official, searchable cheat sheet of the [Snowplow Tracker Protocol](https://docs.snowplow.io/docs/fundamentals/canonical-event/): the main payload parameters with their type, warehouse column and an example value.

<img src="src/images/cheatsheet.png" alt="Screenshot of the Snowplow Tracker Protocol cheat sheet">

- Search parameters, column names, examples and descriptions; matches are highlighted and opened.
- The search is kept in the URL (`/?q=tr_tt`, `/?q=column:page_url`), so a search can be shared as a link. The page can be added to the browser as a search engine: Firefox offers it from the address bar (`public/opensearch.xml`); in Chrome add it under Settings → Search engine → Site search with the URL `…/?q=%s`.
- Click any value to copy it. An open parameter offers **Copy link**, a link to the page filtered to that parameter (`/?q=parameter:tna`). Press <kbd>/</kbd> to jump to the search, <kbd>Esc</kbd> to clear it.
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

### Deploy to Cloudflare
```
yarn deploy
```
Builds the page and uploads `build/` to the `snowplow-cheatsheet` Worker (`wrangler.jsonc`), with the project's own Wrangler. The first time, log in with `npx wrangler login`.

### For AI agents and scripts
`yarn build` also writes machine-readable copies of the cheat sheet (see `scripts/build-llms.js`):

- `/llms.txt`: a short index in the [llms.txt](https://llmstxt.org) format
- `/llms-full.txt`: every parameter as Markdown
- `/cheatsheet.json`: the data the page is built from

`public/_headers` lets any site fetch them (CORS).

### Link preview image
`public/og-image.png` is the image shown when the site's URL is shared (`og:image` and `twitter:image` in `public/index.html`). It is a screenshot of `public/og-image.html`, taken with a 1200 × 630 viewport. After changing that page, take the screenshot again.
