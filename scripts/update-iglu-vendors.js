// Writes the vendors that have schemas in Iglu Central (github.com/snowplow/iglu-central) to
// src/modules/iglu-central-vendors.json. The /decode page offers "Show schema" only for these
// vendors, so the name of a private schema never leaves the page.
// Run with: yarn update-iglu-vendors (Node 18+, no dependencies), and commit the file.

const fs = require('fs');
const path = require('path');

const OUT_FILE = path.join(__dirname, '../src/modules/iglu-central-vendors.json');
const API_URL = 'https://api.github.com/repos/snowplow/iglu-central/contents/schemas';

// Local date as YYYY-MM-DD.
const today = () => {
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

const main = async () => {
    const response = await fetch(API_URL, { headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'snowplow-cheatsheet' } });
    if (!response.ok) throw new Error(`${API_URL}: HTTP ${response.status}`);
    const entries = await response.json();
    if (!Array.isArray(entries)) throw new Error(`${API_URL}: expected a directory listing`);
    const vendors = entries
        .filter(entry => entry.type === 'dir' && typeof entry.name === 'string' && !entry.name.includes('/') && entry.name !== '.' && entry.name !== '..')
        .map(entry => entry.name)
        .sort();
    if (vendors.length < 10) throw new Error(`only ${vendors.length} vendors found: is the API answer complete?`);
    fs.writeFileSync(OUT_FILE, JSON.stringify({ checkedAt: today(), vendors }, null, 2) + '\n');
    console.log(`${vendors.length} vendors written to ${path.relative(process.cwd(), OUT_FILE)}`);
};

main().catch(error => {
    console.error(error.message);
    process.exit(1);
});
