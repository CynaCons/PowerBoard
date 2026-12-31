/**
 * Who may connect to the bridge (REQ-PB-134). Any website can open a
 * socket to this machine; the Origin header is the only thing that tells it apart.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import WebSocket from 'ws';

const serverPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server.js');
let proc;
let port;

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const found = probe.address().port;
      probe.close(() => resolve(found));
    });
  });
}

before(async () => {
  port = await freePort();
  proc = spawn(process.execPath, [serverPath], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      POWERBOARD_BRIDGE_PORT: String(port),
      POWERBOARD_ALLOWED_ORIGINS: 'https://notes.example.com',
    },
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server did not start')), 10_000);
    proc.stderr.on('data', (chunk) => {
      if (chunk.toString().includes('listening on')) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
});

after(() => proc?.kill());

/** Connect with an Origin, send one frame, and report what came of it. */
function attempt(origin, frame) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, origin === undefined ? {} : { origin });
    const types = [];
    const done = (outcome) => {
      clearTimeout(timer);
      ws.terminate();
      resolve({ outcome, types });
    };
    const timer = setTimeout(() => done('open'), 400);
    ws.on('open', () => ws.send(JSON.stringify(frame)));
    ws.on('message', (raw) => types.push(JSON.parse(raw.toString()).type));
    ws.on('close', (code) => done(`closed ${code}`));
    ws.on('error', () => done('refused'));
  });
}

const hello = { v: 1, type: 'hello', app: 'test', appVersion: 'test', notebook: 'Test' };
const peerHello = { v: 1, type: 'peer-hello', agentId: 'x', label: 'x' };

test('a website is refused before it can say anything', async () => {
  for (const origin of [
    'https://evil.example',
    'http://localhost.evil.example',
    'https://cynacons.github.io.evil.example',
  ]) {
    assert.equal((await attempt(origin, hello)).outcome, 'refused', origin);
    assert.equal((await attempt(origin, peerHello)).outcome, 'refused', origin);
  }
});

test('the app may connect from disk, the hosted page, this machine and configured origins', async () => {
  for (const origin of [
    'null',
    'https://cynacons.github.io',
    'http://localhost:5173',
    'http://127.0.0.1:8080',
    'https://notes.example.com',
  ]) {
    assert.equal((await attempt(origin, hello)).outcome, 'open', origin);
  }
});

test('no page can join as an agent, not even one that is allowed to be the app', async () => {
  for (const origin of ['null', 'https://cynacons.github.io', 'http://localhost:5173']) {
    const { outcome, types } = await attempt(origin, peerHello);
    assert.equal(outcome, 'closed 1008', origin);
    assert.ok(!types.includes('peer-welcome'), origin);
  }
});

test('an agent process, which sends no Origin, still joins', async () => {
  const { outcome, types } = await attempt(undefined, peerHello);
  assert.equal(outcome, 'open');
  assert.ok(types.includes('peer-welcome'));
});
