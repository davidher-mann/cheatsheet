#!/usr/bin/env node
// Applies the D1 migrations in ./migrations with the cf CLI.
//
//   node scripts/migrate.mjs local                 the database `cf dev` uses on this machine
//   node scripts/migrate.mjs remote                the database of the deployed Worker, found by name
//   node scripts/migrate.mjs remote <DATABASE_ID>  the same, without the lookup
//
// `cf d1 migrations apply` takes a database ID (a UUID), never a database or binding name.
// Locally the ID is the one cloudflare.config.ts gives the binding in development mode.
// Remotely it is the ID Cloudflare gave the database: passed as argument, set as D1_DATABASE_ID,
// or looked up by the database's name (needs `cf auth login` or CLOUDFLARE_API_TOKEN).
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const workerDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const config = readFileSync(resolve(workerDir, "cloudflare.config.ts"), "utf8");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function fromConfig(constant) {
  const match = config.match(new RegExp(`const ${constant} = "([^"]+)"`));
  if (!match) fail(`${constant} not found in cloudflare.config.ts.`);
  return match[1];
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function cf(args, options = {}) {
  return spawnSync("npx", ["cf", ...args], { cwd: workerDir, encoding: "utf8", ...options });
}

function remoteDatabaseId() {
  const given = process.argv[3] || process.env.D1_DATABASE_ID;
  if (given) {
    if (!UUID.test(given)) fail(`"${given}" is not a D1 database ID (a UUID). \`npx cf d1 list\` shows the IDs.`);
    return given;
  }
  const name = fromConfig("D1_DATABASE_NAME");
  const listed = cf(["d1", "list", "--name", name, "--fields", "uuid,name", "--per-page", "100"]);
  if (listed.status !== 0) {
    fail(`Could not list the D1 databases:\n${listed.stderr.trim()}\nSign in with \`npx cf auth login\`, or pass the database ID: npm run db:migrate:remote -- <DATABASE_ID>`);
  }
  let databases;
  try {
    databases = JSON.parse(listed.stdout);
  } catch {
    fail(`Unexpected answer from \`cf d1 list\`:\n${listed.stdout.slice(0, 300)}`);
  }
  // --name searches; only an exact match is the right database.
  const matches = (Array.isArray(databases) ? databases : []).filter((database) => database.name === name);
  if (matches.length !== 1 || !UUID.test(matches[0].uuid ?? "")) {
    fail(`Found ${matches.length} D1 databases named "${name}". Create it with \`npx cf d1 create --name ${name}\`, or pass the database ID: npm run db:migrate:remote -- <DATABASE_ID>`);
  }
  return matches[0].uuid;
}

const target = process.argv[2];
if (target !== "local" && target !== "remote") {
  fail("Usage: node scripts/migrate.mjs local | remote [DATABASE_ID]");
}

const args = target === "local"
  ? ["d1", "migrations", "apply", fromConfig("LOCAL_D1_DATABASE_ID"), "--local", "--dir", "migrations"]
  : ["d1", "migrations", "apply", remoteDatabaseId(), "--dir", "migrations"];

console.error(`> cf ${args.join(" ")}`);
const applied = cf(args, { stdio: "inherit" });
process.exit(applied.status ?? 1);
