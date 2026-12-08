import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { defineConfig, loadEnv } from "vite";

const repositoryRoot = resolve(import.meta.dirname, "..");

/** Reads a setting the development server needs, and stops with its name when it is missing. */
function requireSetting(env: Record<string, string>, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is required in the repository .env`);

  return value;
}

/**
 * The syntax highlighter decodes HTML entities through a package whose browser build reads
 * `document`, which the diff workers do not have. Its plain build works everywhere.
 */
function entityDecoderWithoutDOM(): string {
  const refractor = createRequire(import.meta.url).resolve("refractor");
  const parseEntities = createRequire(refractor).resolve("parse-entities");
  return createRequire(parseEntities).resolve("decode-named-character-reference");
}

export default defineConfig(({ command, mode, isPreview }) => {
  const plugins = [tailwindcss(), tanstackStart({ spa: { enabled: true } }), react()];
  const resolveOptions = {
    alias: [{ find: /^decode-named-character-reference$/, replacement: entityDecoderWithoutDOM() }],
  };

  // A production build is static files the Go server serves, so it needs no settings. The build
  // also starts a preview server to render the SPA shell page, which needs none either.
  if (command === "build" || isPreview) return { plugins, resolve: resolveOptions };

  const env = { ...loadEnv(mode, repositoryRoot, ""), ...process.env } as Record<string, string>;
  const port = Number(requireSetting(env, "WEB_PORT"));
  if (!Number.isInteger(port) || port <= 0) throw new Error("WEB_PORT must be a port number");

  return {
    plugins,
    resolve: resolveOptions,
    server: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      // The browser calls the API on the same origin, as it does in production.
      proxy: {
        "/api": `http://${requireSetting(env, "LISTEN_ADDR")}`,
        "/mcp": `http://${requireSetting(env, "LISTEN_ADDR")}`,
      },
    },
  };
});
