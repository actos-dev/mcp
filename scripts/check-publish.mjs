import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const pkgPath = resolve(here, "..", "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));

const sections = ["dependencies", "optionalDependencies", "peerDependencies"];
const violations = [];

for (const section of sections) {
  const deps = pkg[section];
  if (!deps) {
    continue;
  }
  for (const [name, spec] of Object.entries(deps)) {
    if (typeof spec === "string" && (spec.startsWith("file:") || spec.startsWith("link:"))) {
      violations.push(`${section}.${name} uses "${spec}"`);
    }
  }
}

if (violations.length > 0) {
  console.error("Refusing to publish @actos-dev/mcp with local dependency specifiers:");
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  console.error(
    'Publish @actos-dev/actos@0.4.0 first, replace file:../node with "^0.4.0" in package.json, and re-run npm publish. See PUBLISH.md.',
  );
  process.exit(1);
}
