#!/usr/bin/env node
// Builds the .mcpb bundle of this repository's MCP server and its MCP Registry
// entry. The same file is used in every Power tools repository; what differs
// per tool is manifest.json and stage.sh next to it.
//
//   node mcpb/bundle.mjs pack  --version 1.2.3 --out tool.mcpb
//   node mcpb/bundle.mjs smoke --file tool.mcpb
//   node mcpb/bundle.mjs entry --server server.json --version 1.2.3 \
//        --url https://github.com/…/tool.mcpb --file tool.mcpb --out out.json
//
// pack: stage.sh copies the server into a fresh folder, the manifest gets its
// version, and the official mcpb CLI validates and zips it.
// smoke: unpacks the bundle, starts the server the way the manifest says, and
// requires an MCP handshake and a non-empty tool list.
// entry: writes the registry entry with the bundle's URL and SHA-256. Set
// KEEP_PACKAGES=true to also list the npm/PyPI package named in server.json.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const MCPB = '@anthropic-ai/mcpb@2.1.2';
const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const [command, ...rest] = process.argv.slice(2);
const opts = {};
for (let i = 0; i < rest.length; i += 2) opts[rest[i].replace(/^--/, '')] = rest[i + 1];
const need = (name) => {
  if (!opts[name]) throw new Error(`--${name} is required`);
  return opts[name];
};
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const run = (cmd, args, options = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...options });

function pack() {
  const version = need('version');
  const out = resolve(need('out'));
  const stage = mkdtempSync(join(tmpdir(), 'mcpb-stage-'));
  try {
    run('bash', [join(here, 'stage.sh'), stage], { cwd: root });
    cpSync(join(here, 'icon.png'), join(stage, 'icon.png'));
    writeJson(join(stage, 'manifest.json'), { ...readJson(join(here, 'manifest.json')), version });
    run('npx', ['-y', MCPB, 'pack', stage, out]);
  } finally {
    rmSync(stage, { recursive: true, force: true });
  }
}

async function smoke() {
  const dir = mkdtempSync(join(tmpdir(), 'mcpb-smoke-'));
  run('npx', ['-y', MCPB, 'unpack', resolve(need('file')), dir]);
  const { command: cmd, args = [], env = {} } = readJson(join(dir, 'manifest.json')).server.mcp_config;
  // Every setting a manifest asks for here is a folder: any empty one will do.
  const folder = mkdtempSync(join(tmpdir(), 'mcpb-setting-'));
  const fill = (text) =>
    text.replaceAll('${__dirname}', dir).replace(/\$\{user_config\.\w+\}/g, folder);
  // A folder of its own: a desktop app starts servers anywhere but the bundle.
  const child = spawn(fill(cmd), args.map(fill), {
    cwd: mkdtempSync(join(tmpdir(), 'mcpb-cwd-')),
    env: { ...process.env, ...Object.fromEntries(Object.entries(env).map(([k, v]) => [k, fill(v)])) },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const waiting = new Map();
  createInterface({ input: child.stdout }).on('line', (line) => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
  });
  const send = (message) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  const request = (id, method, params) =>
    new Promise((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`${method}: no answer in 120 s`)), 120_000);
      waiting.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) fail(new Error(`${method}: ${JSON.stringify(message.error)}`));
        else done(message.result);
      });
      send({ id, method, params });
    });
  child.on('exit', (code) => {
    console.error(`server exited early with code ${code}`);
    process.exit(1);
  });
  const init = await request(1, 'initialize', {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: { name: 'mcpb-smoke', version: '1.0.0' },
  });
  send({ method: 'notifications/initialized' });
  const { tools } = await request(2, 'tools/list', {});
  if (!tools.length) throw new Error('the server lists no tools');
  console.log(`smoke ok: ${init.serverInfo.name} ${init.serverInfo.version}, ${tools.length} tools`);
  child.removeAllListeners('exit');
  child.kill();
  process.exit(0);
}

function entry() {
  const server = readJson(need('server'));
  const version = need('version');
  const listed = server.packages ?? [];
  server.version = version;
  server.packages = [
    ...(process.env.KEEP_PACKAGES === 'true' ? listed : []),
    {
      registryType: 'mcpb',
      identifier: need('url'),
      version,
      fileSha256: createHash('sha256').update(readFileSync(need('file'))).digest('hex'),
      transport: { type: 'stdio' },
    },
  ];
  writeJson(need('out'), server);
}

const commands = { pack, smoke, entry };
if (!commands[command]) throw new Error('usage: bundle.mjs pack|smoke|entry (see the top of this file)');
await commands[command]();
