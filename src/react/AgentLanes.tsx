import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { BoardCard } from '../contract';
import { bubbleLanes, laneDuration, type AgentLane } from '../core/agentLanes';
import { displayName, prefersReducedMotion } from './boardUi';

/** Active lanes first is a viewer preference, kept in this browser (REQ-PB-143). On by default. */
const BUBBLE_KEY = 'powerboard-lanes-bubble';

function readBubble(): boolean {
  try {
    return localStorage.getItem(BUBBLE_KEY) !== 'off';
  } catch {
    return true;
  }
}

function writeBubble(on: boolean) {
  try {
    localStorage.setItem(BUBBLE_KEY, on ? 'on' : 'off');
  } catch {
    // not kept
  }
}

/** Lanes stand side by side as columns, or lie stacked as rows; kept in this browser. Columns by default. */
const ORIENTATION_KEY = 'powerboard-lanes-orientation';
type Orientation = 'columns' | 'rows';

function readOrientation(): Orientation {
  try {
    return localStorage.getItem(ORIENTATION_KEY) === 'rows' ? 'rows' : 'columns';
  } catch {
    return 'columns';
  }
}

function writeOrientation(orientation: Orientation) {
  try {
    localStorage.setItem(ORIENTATION_KEY, orientation);
  } catch {
    // not kept
  }
}

/**
 * Lanes that change place glide there (FLIP): each lane is measured after the render and
 * starts from where it was before.
 */
function useGlide(order: string, orientation: Orientation) {
  const box = useRef<HTMLDivElement>(null);
  const places = useRef(new Map<string, { left: number; top: number }>());
  const laidOut = useRef(orientation);
  useLayoutEffect(() => {
    const root = box.current;
    if (!root) return;
    const next = new Map<string, { left: number; top: number }>();
    const rows = [...root.querySelectorAll<HTMLElement>('[data-lane-name]')];
    for (const row of rows) next.set(row.dataset.laneName!, { left: row.offsetLeft, top: row.offsetTop });
    // Turning rows into columns is a new layout, not a lane changing place: nothing glides.
    const turned = laidOut.current !== orientation;
    laidOut.current = orientation;
    if (!turned && !prefersReducedMotion()) {
      for (const row of rows) {
        const before = places.current.get(row.dataset.laneName!);
        const dx = before ? before.left - row.offsetLeft : 0;
        const dy = before ? before.top - row.offsetTop : 0;
        if (!dx && !dy) continue;
        row.style.transition = 'none';
        row.style.transform = `translate(${dx}px, ${dy}px)`;
        void row.offsetHeight;
        row.style.transition = 'transform 0.55s cubic-bezier(0.2, 0.8, 0.2, 1)';
        row.style.transform = '';
      }
    }
    places.current = next;
  }, [order, orientation]);
  return box;
}

/** Finished cards fade with age down to this, reached after six hours. */
const TAPE_FLOOR = 0.4;
const TAPE_FADE_MS = 6 * 60 * 60_000;

interface AgentLanesProps {
  lanes: AgentLane[];
  /** Agents with no sign of life in the window, folded into one row (REQ-BOARD-075). */
  inactive?: AgentLane[];
  /** "in the last 24 hours": the window the fold is about. */
  windowPhrase?: string;
  /** What to say when no lane is left; a filter can make this happen. */
  emptyText?: string;
  now: number;
  boardTitle: string;
  onOpenCard: (card: BoardCard) => void;
}

function ago(ms: number): string {
  const text = laneDuration(ms);
  return text === 'just now' ? text : `${text} ago`;
}

const STATUS_TEXT: Record<AgentLane['status'], string> = {
  working: 'working',
  needs: 'needs you',
  quiet: 'quiet',
  idle: 'no card',
};

function statusLine(lane: AgentLane, now: number): string {
  if (lane.status === 'working') return `working · #${lane.card?.number}`;
  if (lane.status === 'needs') return `needs you · ${laneDuration(now - lane.since)}`;
  if (lane.status === 'quiet') return `quiet ${laneDuration(now - lane.since)}`;
  if (!lane.lastAt) return 'connected';
  return now - lane.lastAt <= 10 * 60_000 ? 'between cards' : `quiet ${laneDuration(now - lane.lastAt)}`;
}

/**
 * An idle lane shrinks to a strip unless its agent finished something in the last ten minutes,
 * so a lane that just finished keeps showing what it did (REQ-BOARD-084).
 */
function slimIdle(lane: AgentLane, now: number): boolean {
  if (lane.status !== 'idle') return false;
  const latest = lane.trail[0]?.at ?? 0;
  return now - latest > 10 * 60_000;
}

/** REQ-BOARD-074: one lane per agent, the card it holds now on the right, finished cards to the left. As columns (REQ-BOARD-082) the card is on top with the agent's trail under it (REQ-BOARD-083). */
export function AgentLanes({ lanes, inactive = [], windowPhrase = 'in the last 24 hours', emptyText, now, boardTitle, onOpenCard }: AgentLanesProps) {
  const [unfolded, setUnfolded] = useState(false);
  const [bubble, setBubble] = useState(readBubble);
  const [orientation, setOrientation] = useState<Orientation>(readOrientation);
  const columns = orientation === 'columns';
  const ordered = bubble ? bubbleLanes(lanes) : lanes;
  // Idle columns shrink to a slim strip; a click opens one, a click on its head folds it again (REQ-BOARD-084).
  const [openIdle, setOpenIdle] = useState<string[]>([]);
  const toggleIdle = (name: string) => setOpenIdle((open) => (open.includes(name) ? open.filter((item) => item !== name) : [...open, name]));
  const box = useGlide(ordered.map((lane) => lane.name).join('|') + (unfolded ? '+' : '') + openIdle.join(','), orientation);
  // More columns past the right edge: say so in the bar, with the way to get there.
  // The scroller exists only once there is a lane, so the listeners wait for one.
  const hasLanes = lanes.length + inactive.length > 0;
  const [more, setMore] = useState(false);
  useEffect(() => {
    const scroller = box.current?.parentElement;
    if (!scroller || !columns) {
      setMore(false);
      return;
    }
    const check = () => setMore(scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 4);
    check();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(check);
    observer?.observe(scroller);
    if (box.current) observer?.observe(box.current);
    scroller.addEventListener('scroll', check, { passive: true });
    return () => {
      observer?.disconnect();
      scroller.removeEventListener('scroll', check);
    };
  }, [columns, box, hasLanes]);
  // Shift + wheel scrolls the columns sideways, in every browser (REQ-BOARD-084).
  useEffect(() => {
    const scroller = box.current?.parentElement;
    if (!scroller || !columns) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.shiftKey || event.deltaX !== 0 || event.deltaY === 0) return;
      if (scroller.scrollWidth <= scroller.clientWidth) return;
      event.preventDefault();
      scroller.scrollLeft += event.deltaY;
    };
    scroller.addEventListener('wheel', onWheel, { passive: false });
    return () => scroller.removeEventListener('wheel', onWheel);
  }, [columns, box, hasLanes]);
  // Unfolded columns open past the right edge: bring them into view.
  useEffect(() => {
    const scroller = box.current?.parentElement;
    if (!unfolded || !columns || !scroller) return;
    scroller.scrollTo({ left: scroller.scrollWidth, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  }, [unfolded, columns, box]);
  if (!lanes.length && !inactive.length) {
    return (
      <div className="agent-lanes agent-lanes--empty" data-testid="agent-lanes" data-orientation={orientation}>
        <p>{emptyText ?? 'No agent has worked on this board yet. Each agent gets a lane here once it creates, claims or moves a card.'}</p>
      </div>
    );
  }
  const lastSeen = inactive.reduce((latest, lane) => Math.max(latest, lane.lastAt), 0);
  return (
    <div className={`agent-lanes agent-lanes--${orientation}`} data-testid="agent-lanes" data-orientation={orientation}>
      <div className="agent-lanes__bar">
        <span className="agent-lanes__tally">
          {lanes.length} {lanes.length === 1 ? 'agent' : 'agents'} at work
          {more && <span className="agent-lanes__more" data-testid="agent-lanes-more"> · more to the right: Shift + scroll</span>}
        </span>
        <span className="agent-lanes__orientation" role="radiogroup" aria-label="Lane layout">
          {(['columns', 'rows'] as const).map((choice) => (
            <button
              key={choice}
              type="button"
              role="radio"
              aria-checked={orientation === choice}
              data-testid={`agent-lanes-orientation-${choice}`}
              onClick={() => {
                setOrientation(choice);
                writeOrientation(choice);
              }}
            >
              <i className={`agent-lanes__glyph agent-lanes__glyph--${choice}`} aria-hidden="true" />
              {choice === 'columns' ? 'Columns' : 'Rows'}
            </button>
          ))}
        </span>
        <label className="agent-lanes__switch">
          <input
            type="checkbox"
            role="switch"
            data-testid="agent-lanes-bubble"
            checked={bubble}
            onChange={(event) => {
              setBubble(event.target.checked);
              writeBubble(event.target.checked);
            }}
          />
          Active lanes first
        </label>
      </div>
      <div className="agent-lanes__scroll">
      <div ref={box} className="agent-lanes__track" role="list" aria-label="Agent lanes">
      {ordered.map((lane) => <Lane key={lane.name} lane={lane} now={now} boardTitle={boardTitle} onOpenCard={onOpenCard} columns={columns} slim={columns && slimIdle(lane, now) && !openIdle.includes(lane.name)} onToggleIdle={columns && lane.status === 'idle' ? () => toggleIdle(lane.name) : undefined} />)}
      {!lanes.length && (
        <p className="agent-lanes__none" role="listitem">No agent has been active {windowPhrase}.</p>
      )}
      {inactive.length > 0 && (
        <button
          type="button"
          className="agent-lanes__fold"
          role="listitem"
          data-testid="agent-lanes-inactive"
          aria-expanded={unfolded}
          title={columns ? `No activity ${windowPhrase}${lastSeen ? `, last seen ${ago(now - lastSeen)}` : ''}` : undefined}
          onClick={() => setUnfolded((open) => !open)}
        >
          <span className="agent-lanes__fold-caret" aria-hidden="true">{unfolded ? (columns ? '◂' : '▾') : '▸'}</span>
          <span className="agent-lanes__fold-title">{inactive.length} inactive {inactive.length === 1 ? 'agent' : 'agents'}</span>
          <span className="agent-lanes__fold-note">
            no activity {windowPhrase}{lastSeen ? ` · last seen ${ago(now - lastSeen)}` : ''}
          </span>
        </button>
      )}
      {unfolded && inactive.map((lane) => (
        <Lane key={lane.name} lane={lane} now={now} boardTitle={boardTitle} onOpenCard={onOpenCard} columns={columns} inactive />
      ))}
      </div>
      </div>
    </div>
  );
}

function Lane({ lane, now, boardTitle, onOpenCard, columns, inactive, slim, onToggleIdle }: { lane: AgentLane; now: number; boardTitle: string; onOpenCard: (card: BoardCard) => void; columns: boolean; inactive?: boolean; slim?: boolean; onToggleIdle?: () => void }) {
  const nowCard = <NowCard lane={lane} now={now} boardTitle={boardTitle} onOpenCard={onOpenCard} />;
  // The steps ticked on the card in hand since anything else got done: the trail's live end,
  // drawn joined to the Now card.
  const firstOther = lane.trail.findIndex((entry) => entry.kind !== 'step' || entry.card.id !== lane.card?.id);
  const liveRun = lane.card ? (firstOther < 0 ? lane.trail.length : firstOther) : 0;
  return (
    <div
      className={`agent-lane agent-lane--${lane.status}${inactive ? ' agent-lane--inactive' : ''}${slim ? ' agent-lane--slim' : ''}`}
      role="listitem"
      data-testid={`agent-lane-${lane.name}`}
      data-lane-name={lane.name}
      data-status={lane.status}
      style={{ '--lane-color': lane.color } as CSSProperties}
    >
      {slim && (
        <button
          type="button"
          className="agent-lane__strip"
          data-testid={`agent-lane-open-${lane.name}`}
          title={`${lane.name} · ${statusLine(lane, now)}. Click to open.`}
          aria-label={`Open ${lane.name}'s lane, ${statusLine(lane, now)}`}
          onClick={onToggleIdle}
        >
          <span className="agent-lane__avatar" aria-hidden="true">{displayName(lane.name).slice(0, 1).toUpperCase()}</span>
          <span className="agent-lane__strip-name">{lane.name}</span>
        </button>
      )}
      <div
        className={`agent-lane__head${onToggleIdle && !slim ? ' agent-lane__head--fold' : ''}`}
        title={onToggleIdle && !slim ? 'Click to fold this idle lane' : undefined}
        onClick={onToggleIdle && !slim ? onToggleIdle : undefined}
      >
        <span className="agent-lane__avatar" aria-hidden="true">{displayName(lane.name).slice(0, 1).toUpperCase()}</span>
        <span className="agent-lane__name">{lane.name}</span>
        <span className="agent-lane__status" data-testid={`agent-lane-status-${lane.name}`}>
          {lane.status === 'working' && <i className="agent-lane__pulse" aria-hidden="true" />}
          {statusLine(lane, now)}
        </span>
      </div>

      {/* Columns read top down: what the agent holds now, then its trail, newest first (REQ-BOARD-083). */}
      {columns && nowCard}
      {columns && lane.trail.length > 0 && (
        <div className={`agent-lane__done${liveRun > 0 ? ' agent-lane__done--live' : ''}`} aria-hidden="true">
          <span>Trail</span>
          <span>{lane.trail.length}</span>
        </div>
      )}

      {columns ? (
        <ol className="agent-lane__tape agent-lane__trail" data-testid={`agent-lane-tape-${lane.name}`} aria-label={`What ${lane.name} got done, newest first`}>
          {lane.trail.map((entry, index) => {
            const { card, at } = entry;
            const rail = `${index < liveRun ? ' agent-lane__entry--live' : ''}${index + 1 < liveRun ? ' agent-lane__entry--live-next' : ''}`;
            const style = { '--age': Math.max(TAPE_FLOOR, 1 - (now - at) / TAPE_FADE_MS) } as CSSProperties;
            if (entry.kind === 'step') {
              return (
                <li
                  key={`${card.id}/${entry.text}`}
                  className={`agent-lane__entry agent-lane__entry--step${rail}`}
                  data-testid={`agent-lane-step-${lane.name}`}
                  data-card={card.number}
                  style={style}
                >
                  <button type="button" className="agent-lane__step" onClick={() => onOpenCard(card)} title={`#${card.number} ${card.title}`}>
                    <i className="agent-lane__dot" aria-hidden="true" />
                    <span className="agent-lane__step-body">
                      <span className="agent-lane__step-text">{entry.text}</span>
                      <span className="agent-lane__step-ref">#{card.number} · {ago(now - at)}</span>
                    </span>
                  </button>
                </li>
              );
            }
            return (
              <li key={card.id} className={`agent-lane__entry agent-lane__entry--card${rail}`} style={style}>
                <button type="button" className="agent-lane__chip" data-testid={`agent-lane-chip-${card.number}`} onClick={() => onOpenCard(card)}>
                  <span className="agent-lane__check" aria-hidden="true">✓</span>
                  <span className="agent-lane__chip-title">#{card.number} {card.title}</span>
                </button>
                <span className="agent-lane__ago">{ago(now - at)}</span>
              </li>
            );
          })}
        </ol>
      ) : (
        <ol className="agent-lane__tape" data-testid={`agent-lane-tape-${lane.name}`} aria-label={`Cards ${lane.name} finished`}>
          {lane.finished.map(({ card, at }) => (
            <li key={card.id} style={{ opacity: Math.max(TAPE_FLOOR, 1 - (now - at) / TAPE_FADE_MS) }}>
              <button type="button" className="agent-lane__chip" data-testid={`agent-lane-chip-${card.number}`} onClick={() => onOpenCard(card)}>
                <span className="agent-lane__check" aria-hidden="true">✓</span>
                <span className="agent-lane__chip-title">#{card.number} {card.title}</span>
              </button>
              <span className="agent-lane__ago">{ago(now - at)}</span>
            </li>
          ))}
        </ol>
      )}

      {!columns && nowCard}
    </div>
  );
}

function NowCard({ lane, now, boardTitle, onOpenCard }: { lane: AgentLane; now: number; boardTitle: string; onOpenCard: (card: BoardCard) => void }) {
  const { card } = lane;
  if (!card) {
    const last = lane.finished[0];
    return (
      <div className="agent-lane__now agent-lane__now--idle" data-testid={`agent-lane-now-${lane.name}`}>
        <strong>{lane.lastAt ? statusLine(lane, now).replace(/^quiet/, 'Quiet for').replace(/^between/, 'Between') : 'Connected, no card yet'}</strong>
        {last && <span>Last: #{last.card.number} {last.card.title} ✓</span>}
      </div>
    );
  }
  const total = card.checklist.length;
  const ticked = card.checklist.filter((item) => item.done).length;
  const context = [boardTitle, ...card.labels].join(' · ');
  return (
    <button
      type="button"
      className={`agent-lane__now agent-lane__now--${lane.status}`}
      data-testid={`agent-lane-now-${lane.name}`}
      onClick={() => onOpenCard(card)}
      aria-label={`#${card.number} ${card.title}, ${STATUS_TEXT[lane.status]}`}
    >
      <span className="agent-lane__context">
        <span>{context}</span>
        {lane.status !== 'needs' && lane.startedAt !== undefined && <span>{laneDuration(now - lane.startedAt)}</span>}
      </span>
      <span className="agent-lane__title">#{card.number} {card.title}</span>
      {lane.status === 'needs' ? (
        <span className="agent-lane__line">
          <span className="agent-lane__badge">Needs you</span>
          <span className="agent-lane__question" data-testid={`agent-lane-question-${lane.name}`}>
            {card.question ? `“${card.question}”` : 'Waiting on you'}
          </span>
        </span>
      ) : (
        <span className="agent-lane__line" data-testid={`agent-lane-item-${lane.name}`}>
          {lane.status === 'working' && <i className="agent-lane__ping" data-testid={`agent-lane-ping-${lane.name}`} aria-hidden="true" />}
          {lane.status === 'quiet' && <span className="agent-lane__quiet">Quiet {laneDuration(now - lane.since)} ·</span>}
          <span>{lane.item ? lane.item.text : total ? 'All items ticked' : 'No checklist'}</span>
        </span>
      )}
      <span className="agent-lane__foot">
        <span className="agent-lane__pips" aria-hidden="true">
          {card.checklist.map((item, index) => (
            <i
              key={item.id}
              className={item.done ? 'agent-lane__pip agent-lane__pip--done' : index === ticked && lane.status === 'working' ? 'agent-lane__pip agent-lane__pip--now' : 'agent-lane__pip'}
            />
          ))}
        </span>
        <span className="agent-lane__count" data-testid={`agent-lane-count-${lane.name}`}>
          {lane.status === 'needs' ? `asked ${ago(now - lane.since)}` : total ? `${ticked}/${total} items` : ''}
        </span>
      </span>
    </button>
  );
}
