import type { BoardCard, BoardCheckItem, BoardEvent } from '../contract';

/**
 * Lanes view (REQ-BOARD-074): one lane per agent, what it holds now on the right,
 * the cards it finished trailing to the left. Owner pick 2026-12-01 (prototype C, "Now cards").
 */

/** Quiet after this long without a sign of life, as on the rest of the board (AGENT_QUIET_MS). */
const QUIET_MS = 10 * 60_000;

/**
 * Lane colours, one per agent in the order they first acted on the board. The board's avatar
 * colour is a hash of the name, so several agents can share one; lanes sit side by side and
 * need distinct colours. The avatar palette's orange is left out: it reads as the fault colour.
 */
export const LANE_PALETTE = ['#2563eb', '#7c3aed', '#0f766e', '#a21caf', '#0e7490', '#4d7c0f', '#475569', '#be185d'];

/** How many finished cards a lane keeps on its tape. */
export const LANE_TAPE_MAX = 12;

/** How many entries a lane keeps on its trail (finished cards and ticked items together). */
export const LANE_TRAIL_MAX = 30;

export type LaneStatus = 'needs' | 'working' | 'quiet' | 'idle';

export interface LaneFinished {
  card: BoardCard;
  at: number;
}

/**
 * One thing the agent got done (REQ-BOARD-083): a card it finished, or a checklist item it
 * ticked (a step). `card` is the card the entry belongs to.
 */
export type LaneTrailEntry =
  | { kind: 'card'; card: BoardCard; at: number }
  | { kind: 'step'; card: BoardCard; text: string; at: number };

export interface AgentLane {
  name: string;
  color: string;
  status: LaneStatus;
  /** The card the agent holds now: claimed, in To do, In progress or Waiting. */
  card?: BoardCard;
  /** The first unticked checklist item of that card. */
  item?: BoardCheckItem;
  /** When the agent took the card (its last claim or move to In progress), else when the card was made. */
  startedAt?: number;
  /** Since when the lane is in its status: the move to Waiting, or the last sign of life. */
  since: number;
  /** Last sign of life on this board, or 0 for a connected agent that never acted here. */
  lastAt: number;
  /** Finished cards, newest first. */
  finished: LaneFinished[];
  /** Finished cards and ticked checklist items together, newest first (REQ-BOARD-083). */
  trail: LaneTrailEntry[];
}

export interface LaneAgentInfo {
  lastActionAt: number;
  cardId?: string;
}

export interface LanesInput {
  cards: BoardCard[];
  events: BoardEvent[];
  /** Live presence per agent name (the presence store's actors). */
  actors: Record<string, LaneAgentInfo>;
  /** Agents connected to the board right now, by label. */
  connected: string[];
  /** Names that have left, with when. */
  left: Record<string, number>;
  now: number;
  /** True when the bridge says no agent is connected at all. */
  agentsGone?: boolean;
}

const OWNER = 'you';
const holdable = (card: BoardCard) => !card.archivedAt && card.column !== 'done';

export function agentLanes(input: LanesInput): AgentLane[] {
  const { cards, events, actors, connected, left, now, agentsGone } = input;
  const byId = new Map(cards.map((card) => [card.id, card]));

  // Every agent that acted on this board, in order of first appearance, then cards assigned to
  // agents with no event left in the log, then connected agents that never acted here.
  const order: string[] = [];
  const add = (name?: string) => {
    if (!name || name === OWNER || order.includes(name)) return;
    order.push(name);
  };
  for (const event of [...events].sort((a, b) => a.seq - b.seq)) add(event.actor);
  for (const card of [...cards].sort((a, b) => a.createdAt - b.createdAt)) add(card.assignee);
  for (const name of connected) add(name);

  return order.map((name, index) => {
    const mine = events.filter((event) => event.actor === name);
    const actor = actors[name];
    const lastEvent = mine.reduce((latest, event) => Math.max(latest, event.at), 0);
    const lastAt = Math.max(lastEvent, actor?.lastActionAt ?? 0);

    // The held card: the one presence says it works on, else its most recently touched open card.
    let card: BoardCard | undefined;
    const presenceCard = actor?.cardId ? byId.get(actor.cardId) : undefined;
    if (presenceCard && holdable(presenceCard) && presenceCard.assignee === name) card = presenceCard;
    if (!card) {
      card = cards
        .filter((item) => holdable(item) && item.assignee === name && item.column !== 'todo')
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    }

    const finishedAt = new Map<string, number>();
    for (const event of mine) {
      if (event.type === 'moved' && event.to === 'done' && event.cardId) finishedAt.set(event.cardId, event.at);
    }
    for (const item of cards) {
      if (item.column === 'done' && item.assignee === name && !finishedAt.has(item.id)) {
        // A card finished by someone else's hand still belongs to its assignee's history.
        const moved = events.filter((event) => event.cardId === item.id && event.type === 'moved' && event.to === 'done');
        finishedAt.set(item.id, moved.length ? moved[moved.length - 1].at : item.updatedAt);
      }
    }
    const finished = [...finishedAt.entries()]
      .map(([id, at]) => ({ card: byId.get(id), at }))
      .filter((entry): entry is LaneFinished => Boolean(entry.card && !entry.card.archivedAt && entry.card.column === 'done'))
      .sort((a, b) => b.at - a.at)
      .slice(0, LANE_TAPE_MAX);

    // Steps: the items this agent ticked that are still ticked. The log does not say whether a
    // 'checked' event ticked or unticked, so the card's checklist decides; the latest event
    // for an item gives its time.
    const stepAt = new Map<string, { card: BoardCard; text: string; at: number; seq: number }>();
    for (const event of mine) {
      if (event.type !== 'checked' || !event.cardId || !event.text) continue;
      const on = byId.get(event.cardId);
      if (!on || on.archivedAt || !on.checklist.some((entry) => entry.done && entry.text === event.text)) continue;
      const key = `${on.id}\n${event.text}`;
      const known = stepAt.get(key);
      if (!known || event.seq > known.seq) stepAt.set(key, { card: on, text: event.text, at: event.at, seq: event.seq });
    }
    const steps = [...stepAt.values()]
      .sort((a, b) => b.at - a.at || b.seq - a.seq)
      .map(({ card: on, text, at }): LaneTrailEntry => ({ kind: 'step', card: on, text, at }));
    const trail = [...finished.map((entry): LaneTrailEntry => ({ kind: 'card', ...entry })), ...steps]
      // Newest first; at the same instant the card stands over its last steps. The sort is
      // stable, so steps ticked in the same instant keep their order, last tick first.
      .sort((a, b) => b.at - a.at || Number(b.kind === 'card') - Number(a.kind === 'card'))
      .slice(0, LANE_TRAIL_MAX);

    const base = { name, color: LANE_PALETTE[index % LANE_PALETTE.length], lastAt, finished, trail };
    if (!card) return { ...base, status: 'idle' as const, since: lastAt };

    const held = card;
    const onCard = events.filter((event) => event.cardId === held.id);
    const taken = onCard.filter((event) => event.actor === name
      && (event.type === 'claimed' || (event.type === 'moved' && event.to === 'doing')));
    const startedAt = taken.length ? taken[taken.length - 1].at : held.createdAt;
    const item = held.checklist.find((entry) => !entry.done);

    if (held.column === 'waiting') {
      const asked = onCard.filter((event) => event.type === 'moved' && event.to === 'waiting');
      return { ...base, status: 'needs' as const, card: held, item, startedAt, since: asked.length ? asked[asked.length - 1].at : held.updatedAt };
    }
    const alive = now - lastAt <= QUIET_MS && !left[name] && !agentsGone;
    return { ...base, status: alive ? 'working' as const : 'quiet' as const, card: held, item, startedAt, since: lastAt };
  });
}

/** "just now", "12 min", "2 h 05": a duration for the lanes. */
export function laneDuration(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ${String(minutes % 60).padStart(2, '0')}`;
  return `${Math.floor(hours / 24)} d`;
}

export interface LaneScope {
  /** Agents with no sign of life since this time fold away (the Recent window, else 24 h). */
  activeSince: number;
  /** Agents connected to the board right now; they always keep a lane. */
  connected: string[];
  /** Needs me: only lanes whose card waits on the owner. */
  needsMe?: boolean;
  /** Recent filter on: finished cards and steps older than `activeSince` leave the tape and the trail. */
  recentOn?: boolean;
  /** Label filter on: lanes with nothing left to show drop out. */
  labelsOn?: boolean;
}

export interface ScopedLanes {
  shown: AgentLane[];
  /** Agents with no recent sign of life, folded into one row (REQ-BOARD-075). */
  inactive: AgentLane[];
}

/**
 * Which lanes show (REQ-BOARD-075). A lane stays when its agent is connected, has acted since
 * `activeSince`, or holds a card that waits on the owner; the others fold away. The board's
 * Needs me, Recent and label filters narrow the lanes the same way they narrow the cards.
 */
export function scopeLanes(lanes: AgentLane[], scope: LaneScope): ScopedLanes {
  const { activeSince, connected, needsMe, recentOn, labelsOn } = scope;
  const trimmed = lanes.map((lane) => (recentOn
    ? {
      ...lane,
      finished: lane.finished.filter((entry) => entry.at >= activeSince),
      trail: lane.trail.filter((entry) => entry.at >= activeSince),
    }
    : lane));
  const relevant = trimmed.filter((lane) => {
    if (needsMe) return lane.status === 'needs';
    if (labelsOn) return Boolean(lane.card || lane.finished.length || lane.trail.length);
    return true;
  });
  if (needsMe) return { shown: relevant, inactive: [] };
  const live = (lane: AgentLane) => lane.status === 'needs'
    || connected.includes(lane.name)
    || lane.lastAt >= activeSince;
  return { shown: relevant.filter(live), inactive: relevant.filter((lane) => !live(lane)) };
}

const BUBBLE_RANK: Record<LaneStatus, number> = { needs: 0, working: 1, quiet: 2, idle: 3 };

/**
 * Active lanes first (REQ-BOARD-076): waiting on the owner, then working, then holding a card
 * but quiet, then holding nothing. Lanes of the same kind keep their order of first appearance,
 * so a lane moves only when its agent's state changes.
 */
export function bubbleLanes(lanes: AgentLane[]): AgentLane[] {
  return lanes
    .map((lane, index) => ({ lane, index }))
    .sort((a, b) => BUBBLE_RANK[a.lane.status] - BUBBLE_RANK[b.lane.status] || a.index - b.index)
    .map((entry) => entry.lane);
}
