#!/usr/bin/env bash
# Copies the MCP server into $1, the folder bundle.mjs packs. Run from the repository root.
set -euo pipefail
cp mcp/server.js mcp/package.json mcp/package-lock.json mcp/README.md LICENSE "$1/"
cp mcp-tools/index.js "$1/mcp-tools.js"
npm ci --prefix "$1" --omit=dev --ignore-scripts
