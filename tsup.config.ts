import { readFileSync } from "node:fs";
import { defineConfig } from "tsup";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
};

export default defineConfig([
  {
    entry: ["src/index.ts"],
    format: ["esm"],
    dts: true,
    sourcemap: true,
    clean: true,
    treeshake: true,
    target: "node20",
    define: {
      __ACTOS_MCP_VERSION__: JSON.stringify(pkg.version),
    },
  },
  {
    entry: ["src/cli.ts"],
    format: ["esm"],
    dts: false,
    sourcemap: true,
    clean: false,
    treeshake: true,
    target: "node20",
    banner: {
      js: "#!/usr/bin/env node",
    },
    define: {
      __ACTOS_MCP_VERSION__: JSON.stringify(pkg.version),
    },
  },
]);
