// Writes machine-readable copies of the cheat sheet into build/, for AI agents and scripts:
//   /cheatsheet.json  the data the page is built from
//   /llms.txt         a short index (https://llmstxt.org)
//   /llms-full.txt    every parameter as Markdown
// Runs after react-scripts build (see "build" in package.json), so it always uses
// the same src/modules/cheatsheet.json as the page. Node 18+, no dependencies.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BUILD = path.join(ROOT, 'build');
const cheatsheet = require('../src/modules/cheatsheet.json');
const { checkedAt } = require('../src/modules/docs-check.json');

const TITLE = 'Tracker Protocol Cheat Sheet for Snowplow';
const SUMMARY = 'Unofficial community cheat sheet of the Snowplow Tracker Protocol: '
    + 'the payload parameters a tracker sends to the collector, with each one\'s type, '
    + 'warehouse column and an example value. Not affiliated with Snowplow; '
    + 'where this differs from the official docs, the docs are right.';

const checkedLine = checkedAt
    ? `Content last checked against the official Snowplow docs on ${checkedAt}.`
    : '';

const label = text => text.replace(/:$/, '');
const card = c => c.content.map(p => `\`${p.parameter}\``).join(', ');

const llmsTxt = () => [
    `# ${TITLE}`,
    '',
    `> ${SUMMARY}`,
    '',
    checkedLine,
    '',
    'Each parameter has its name in the tracker payload (e.g. `tna`), a title, a description, '
    + 'whether it is required, and some of: type, warehouse column (column_name), example value, '
    + 'allowed values and how it is stored.',
    '',
    '## Data',
    '',
    '- [All parameters as Markdown](/llms-full.txt): every category and parameter in one file',
    '- [All parameters as JSON](/cheatsheet.json): the data the page is built from. '
    + 'An array of categories `{title, link, note?, content}`; each item of `content` is '
    + '`{title, parameter, link, description, required?, table}` and `table` holds '
    + '`[label, value]` pairs such as `["column_name:", "name_tracker"]`',
    '- [MCP server](/mcp): remote MCP server (Streamable HTTP, no auth, read-only) with the tools '
    + 'lookup_parameter, search_parameters, list_categories and decode_payload, which turns a raw '
    + 'tracker GET URL or POST body into named fields with their warehouse columns',
    '',
    '## Categories',
    '',
    ...cheatsheet.map(c => `- [${c.title}](${c.link}): ${card(c)}`),
    '',
    '## Official documentation',
    '',
    '- [Snowplow canonical event](https://docs.snowplow.io/docs/fundamentals/canonical-event/): '
    + 'all fields of the enriched event',
    '- [Snowplow HTTP requests](https://docs.snowplow.io/docs/events/http-requests/): '
    + 'how trackers send events to the collector',
    '',
].join('\n');

const parameterMd = p => {
    const rows = (p.table || []).filter(([name]) => name !== 'parameter:');
    return [
        `### \`${p.parameter}\`: ${p.title}`,
        '',
        p.description,
        '',
        ...(p.required ? ['- required: yes'] : []),
        ...rows.map(([name, value]) => `- ${label(name)}: ${value}`),
        `- docs: ${p.link}`,
        '',
    ].join('\n');
};

const categoryMd = c => [
    `## ${c.title}`,
    '',
    `Docs: ${c.link}`,
    '',
    ...(c.note ? [c.note, ''] : []),
    ...c.content.map(parameterMd),
].join('\n');

const llmsFullTxt = () => [
    `# ${TITLE}`,
    '',
    `> ${SUMMARY}`,
    '',
    checkedLine,
    '',
    ...cheatsheet.map(categoryMd),
].join('\n');

if (!fs.existsSync(BUILD)) {
    console.error('build/ does not exist: run react-scripts build first.');
    process.exit(1);
}

fs.writeFileSync(path.join(BUILD, 'cheatsheet.json'), JSON.stringify(cheatsheet, null, 2) + '\n');
fs.writeFileSync(path.join(BUILD, 'llms.txt'), llmsTxt());
fs.writeFileSync(path.join(BUILD, 'llms-full.txt'), llmsFullTxt());
console.log('Wrote build/cheatsheet.json, build/llms.txt and build/llms-full.txt.');
