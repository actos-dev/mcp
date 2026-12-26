# Publishing `@actos-dev/mcp`

## Pre-flight Checklist

1. **Publish `@actos-dev/actos@0.4.0` first** from the `actos-dev/node` repository:
   ```sh
   cd ../node
   npm run typecheck && npm run lint && npm test && npm run build
   npm publish --access public
   ```

2. **Replace the local dependency specifier in `package.json`**:
   Change:
   ```json
   "@actos-dev/actos": "file:../node"
   ```
   To:
   ```json
   "@actos-dev/actos": "^0.4.0"
   ```
   Then regenerate `package-lock.json`:
   ```sh
   npm install
   ```
   > Note: `scripts/check-publish.mjs` runs automatically during `prepublishOnly` and refuses to publish while any `file:` or `link:` dependency specifier exists.

3. **Verify everything cleanly**:
   ```sh
   npm run typecheck && npm run lint && npm test && npm run build
   node dist/cli.js --help
   node dist/cli.js doctor --json
   ```

4. **Publish `@actos-dev/mcp` to npm**:
   ```sh
   npm publish --access public
   ```

5. **Tag the release in Git** (matching `package.json`, `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, and `server.json`):
   ```sh
   git tag -a v0.1.0 -m "v0.1.0"
   git push origin main --tags
   ```

6. **(Optional) Submit `server.json` to the Official MCP Registry**:
   ```sh
   mcp-publisher login github
   mcp-publisher publish
   ```
