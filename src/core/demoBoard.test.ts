/**
 * Covers: REQ-PB-146
 *
 * The live demo (site/demo-board.json, embedded by scripts/build-pages-demo.mjs) is the
 * showcase for agent Lanes: a busy team, one agent waiting on you, trails of ticked
 * sub-tasks, an idle lane old enough to fold to a strip and agents folded as inactive.
 * Owner request 2026-12-18: "We should have this highlighted on a real complex example".
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { agentLanes, scopeLanes } from './agentLanes';

const file = JSON.parse(fs.readFileSync(path.resolve('site/demo-board.json'), 'utf8'));
const board = file.boards[0].board;

describe('live demo board (REQ-PB-146)', () => {
  it('shows a busy team in Lanes at the moment the Pages clock sets', () => {
    const now = Math.max(...board.events.map((e: { at: number }) => e.at)) + 90_000;
    const all = agentLanes({ cards: board.cards, events: board.events, actors: {}, connected: [], left: {}, now });
    const { shown, inactive } = scopeLanes(all, { activeSince: now - 24 * 60 * 60_000, connected: [] });
    const by = (status: string) => shown.filter((lane) => lane.status === status);

    expect(shown.length).toBeGreaterThanOrEqual(8);
    expect(inactive.length).toBeGreaterThanOrEqual(2);
    expect(by('needs')).toHaveLength(1);
    expect(by('working').length).toBeGreaterThanOrEqual(4);
    expect(by('quiet').length).toBeGreaterThanOrEqual(1);
    const idleFor = by('idle').map((lane) => now - (lane.trail[0]?.at ?? 0));
    expect(idleFor.some((ms) => ms > 10 * 60_000)).toBe(true);
    expect(idleFor.some((ms) => ms <= 10 * 60_000)).toBe(true);
    for (const lane of shown) expect(lane.trail.some((entry) => entry.kind === 'step'), lane.name).toBe(true);
    expect(shown.filter((lane) => lane.trail.length >= 10).length).toBeGreaterThanOrEqual(3);
  });

  it('opens in Lanes on a first visit and keeps a view the visitor chose', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-demo-'));
    const template = path.join(dir, 'template.html');
    const out = path.join(dir, 'index.html');
    fs.writeFileSync(template, '<html><head></head><body></body></html>');
    execFileSync('node', ['scripts/build-pages-demo.mjs', template, 'site/demo-board.json', out]);
    expect(fs.readFileSync(out, 'utf8')).toContain(
      "if (!localStorage.getItem('powerboard-board-view')) localStorage.setItem('powerboard-board-view', 'lanes')",
    );
  });
});
