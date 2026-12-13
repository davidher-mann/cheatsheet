import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { cloudflare } from "@cloudflare/vite-plugin";

const __dirname = dirname(fileURLToPath(import.meta.url));
const craBuildIndex = resolve(__dirname, "../build/index.html");

// Packages the existing CRA production build (../build) as Workers Static Assets
// without changing the frontend CRA / React 17 toolchain.
export default defineConfig(({ command }) => {
  if (!existsSync(craBuildIndex)) {
    const message =
      "Missing CRA production build at ../build/index.html. Run 'npm run build' in the repository root before building or serving the Worker.";
    if (command === "build") {
      throw new Error(message);
    }
    console.warn(`[worker/vite.config.ts] WARNING: ${message}`);
  }

  return {
    publicDir: "../build",
    plugins: [cloudflare()],
  };
});
