/**
 * Unsaved work survives a reload, a crash or a closed tab (REQ-PB-116).
 *
 * Boards live only in this page until they are saved into a file, so every
 * unsaved change is also copied to localStorage, one copy per opened file. On
 * the next start the copy is loaded straight away, and a notice offers the
 * file's own content instead. A save removes the copy.
 */

import { create } from 'zustand';
import type { PowerBoardFile } from '../contract';
import { parseFile } from './fileFormat';
import { useAppStore } from './store';

const KEY_PREFIX = 'powerboard-recovery:';
const COPY_DEBOUNCE_MS = 300;

interface RecoveryNotice {
  /** When the restored copy was made; null when nothing was restored. */
  restoredAt: number | null;
  /** The boards as the opened file has them, behind "Discard them". */
  original: PowerBoardFile | null;
}

export const useRecoveryStore = create<RecoveryNotice>(() => ({
  restoredAt: null,
  original: null,
}));

function recoveryKey(): string {
  return KEY_PREFIX + window.location.origin + window.location.pathname;
}

/** True when this browser holds the latest changes; false when storage refused them. */
let copyIsCurrent = true;

function writeCopy(): void {
  try {
    const { file } = useAppStore.getState();
    localStorage.setItem(
      recoveryKey(),
      JSON.stringify({ at: Date.now(), file: JSON.stringify(file) }),
    );
    copyIsCurrent = true;
  } catch (error) {
    copyIsCurrent = false;
    console.warn('[PowerBoard] could not keep a copy of unsaved changes:', error);
  }
}

function removeCopy(): void {
  try {
    localStorage.removeItem(recoveryKey());
  } catch {
    // Storage is off: there is no copy either.
  }
  copyIsCurrent = true;
}

function readCopy(): { at: number; file: PowerBoardFile } | null {
  try {
    const raw = localStorage.getItem(recoveryKey());
    if (!raw) return null;
    const value = JSON.parse(raw) as { at?: unknown; file?: unknown };
    if (typeof value.file !== 'string') return null;
    const file = parseFile(value.file);
    if (!file) return null;
    return { at: typeof value.at === 'number' ? value.at : Date.now(), file };
  } catch {
    return null;
  }
}

/** Load `original`, or the unsaved copy left by an earlier visit when there is one. */
export function loadWithRecovery(original: PowerBoardFile): void {
  const copy = readCopy();
  // Only having looked at another board is not work worth a notice.
  if (!copy || JSON.stringify(copy.file.boards) === JSON.stringify(original.boards)) {
    useAppStore.getState().setFile(original);
    return;
  }
  useAppStore.getState().setFile(copy.file, true);
  useRecoveryStore.setState({ restoredAt: copy.at, original });
}

export function dismissRecoveryNotice(): void {
  useRecoveryStore.setState({ restoredAt: null, original: null });
}

/** Drop the restored changes and go back to what the opened file holds. */
export function restoreSavedFile(): void {
  const { original } = useRecoveryStore.getState();
  if (original) useAppStore.getState().setFile(original);
  dismissRecoveryNotice();
}

/**
 * Keep the copy in step with the store, and ask before leaving when the browser
 * could not keep one. Returns a cleanup function.
 */
export function startRecovery(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    writeCopy();
  };

  const unsubscribe = useAppStore.subscribe((state, previous) => {
    if (state.file === previous.file && state.dirty === previous.dirty) return;
    if (timer) clearTimeout(timer);
    timer = null;
    if (state.dirty) {
      timer = setTimeout(flush, COPY_DEBOUNCE_MS);
    } else {
      removeCopy();
      dismissRecoveryNotice();
    }
  });

  const onBeforeUnload = (event: BeforeUnloadEvent) => {
    flush();
    if (useAppStore.getState().dirty && !copyIsCurrent) event.preventDefault();
  };
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', onBeforeUnload);

  return () => {
    unsubscribe();
    flush();
    window.removeEventListener('pagehide', flush);
    window.removeEventListener('beforeunload', onBeforeUnload);
  };
}
