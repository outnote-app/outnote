import { useCallback, useEffect, useRef } from "react";

export const LAUNCH_SYNC_DELAY_MS = 2_500;
export const OUTLINE_POLL_INTERVAL_MS = 4 * 60 * 1000;
export const OUTLINE_FOCUS_COOLDOWN_MS = 60 * 1000;
export const TODOIST_POLL_INTERVAL_MS = 2 * 60 * 1000;
export const TODOIST_FOCUS_COOLDOWN_MS = 45 * 1000;
export const ONLINE_RECOVERY_COOLDOWN_MS = 5 * 1000;
export const POLL_TICK_MS = 30 * 1000;
export const MAX_BACKOFF_MS = 30 * 60 * 1000;

export type SyncTrigger = "launch" | "focus" | "online" | "poll";

export interface SyncOutcomeResult {
  ok: boolean;
  authExpired?: boolean;
}

export interface SyncChannelState {
  lastAttemptAt: number;
  lastSuccessAt: number;
  consecutiveFailures: number;
  inFlight: boolean;
}

export interface SyncEligibilityOptions {
  enabled: boolean;
  isHidden: boolean;
  isOffline: boolean;
  isAuthExpired: boolean;
  isUserEditing?: boolean;
  pollIntervalMs: number;
  focusCooldownMs: number;
  maxBackoffMs?: number;
}

export function createSyncChannelState(): SyncChannelState {
  return {
    lastAttemptAt: 0,
    lastSuccessAt: 0,
    consecutiveFailures: 0,
    inFlight: false,
  };
}

export function computeBackoffMs(
  baseMs: number,
  consecutiveFailures: number,
  maxMs = MAX_BACKOFF_MS,
): number {
  if (consecutiveFailures <= 0) return 0;
  return Math.min(maxMs, baseMs * Math.pow(2, consecutiveFailures - 1));
}

export function shouldRunBackgroundSync(
  state: SyncChannelState,
  trigger: SyncTrigger,
  now: number,
  opts: SyncEligibilityOptions,
): boolean {
  if (
    !opts.enabled ||
    state.inFlight ||
    opts.isHidden ||
    opts.isOffline ||
    opts.isAuthExpired ||
    Boolean(opts.isUserEditing)
  ) {
    return false;
  }

  if (trigger === "launch") {
    return state.lastAttemptAt === 0;
  }

  if (trigger === "online") {
    return state.lastAttemptAt === 0 || now - state.lastAttemptAt >= ONLINE_RECOVERY_COOLDOWN_MS;
  }

  if (trigger === "focus") {
    const backoff = computeBackoffMs(
      opts.focusCooldownMs,
      state.consecutiveFailures,
      opts.maxBackoffMs,
    );
    const required = Math.max(opts.focusCooldownMs, backoff);
    return state.lastAttemptAt === 0 || now - state.lastAttemptAt >= required;
  }

  const backoff = computeBackoffMs(
    opts.pollIntervalMs,
    state.consecutiveFailures,
    opts.maxBackoffMs,
  );
  const required = Math.max(opts.pollIntervalMs, backoff);
  return state.lastAttemptAt === 0 || now - state.lastAttemptAt >= required;
}

export interface UseAutoSyncOptions {
  enabled: boolean;
  outlineWorkspaceIds: string[];
  authExpiredWsIds: Set<string>;
  taskAccountId: string | null;
  taskAuthExpired: boolean;
  isUserEditing: () => boolean;
  syncOutlineWorkspace: (wsId: string) => Promise<SyncOutcomeResult>;
  syncTodoistAccount: (accountId: string) => Promise<SyncOutcomeResult>;
  launchDelayMs?: number;
  pollTickMs?: number;
  outlinePollMs?: number;
  outlineFocusCooldownMs?: number;
  todoistPollMs?: number;
  todoistFocusCooldownMs?: number;
}

export interface AutoSyncNotifier {
  notifyOutlineSynced: (wsId: string, ok: boolean) => void;
  notifyTodoistSynced: (accountId: string, ok: boolean) => void;
}

export function useAutoSync(options: UseAutoSyncOptions): AutoSyncNotifier {
  const {
    enabled,
    outlineWorkspaceIds,
    authExpiredWsIds,
    taskAccountId,
    taskAuthExpired,
    isUserEditing,
    syncOutlineWorkspace,
    syncTodoistAccount,
    launchDelayMs = LAUNCH_SYNC_DELAY_MS,
    pollTickMs = POLL_TICK_MS,
    outlinePollMs = OUTLINE_POLL_INTERVAL_MS,
    outlineFocusCooldownMs = OUTLINE_FOCUS_COOLDOWN_MS,
    todoistPollMs = TODOIST_POLL_INTERVAL_MS,
    todoistFocusCooldownMs = TODOIST_FOCUS_COOLDOWN_MS,
  } = options;

  const outlineStatesRef = useRef<Map<string, SyncChannelState>>(new Map());
  const outlineQueueBusyRef = useRef(false);
  const todoistStateRef = useRef<SyncChannelState>(createSyncChannelState());
  const todoistAccountRef = useRef<string | null>(taskAccountId);
  const launchDoneRef = useRef(false);

  const optsRef = useRef({
    enabled,
    outlineWorkspaceIds,
    authExpiredWsIds,
    taskAccountId,
    taskAuthExpired,
    isUserEditing,
    syncOutlineWorkspace,
    syncTodoistAccount,
    outlinePollMs,
    outlineFocusCooldownMs,
    todoistPollMs,
    todoistFocusCooldownMs,
  });
  optsRef.current = {
    enabled,
    outlineWorkspaceIds,
    authExpiredWsIds,
    taskAccountId,
    taskAuthExpired,
    isUserEditing,
    syncOutlineWorkspace,
    syncTodoistAccount,
    outlinePollMs,
    outlineFocusCooldownMs,
    todoistPollMs,
    todoistFocusCooldownMs,
  };

  useEffect(() => {
    if (todoistAccountRef.current !== taskAccountId) {
      todoistAccountRef.current = taskAccountId;
      todoistStateRef.current = createSyncChannelState();
    }
  }, [taskAccountId]);

  const getOutlineState = useCallback((wsId: string): SyncChannelState => {
    let existing = outlineStatesRef.current.get(wsId);
    if (!existing) {
      existing = createSyncChannelState();
      outlineStatesRef.current.set(wsId, existing);
    }
    return existing;
  }, []);

  const notifyOutlineSynced = useCallback(
    (wsId: string, ok: boolean) => {
      const st = getOutlineState(wsId);
      const now = Date.now();
      st.lastAttemptAt = now;
      if (ok) {
        st.lastSuccessAt = now;
        st.consecutiveFailures = 0;
      } else {
        st.consecutiveFailures += 1;
      }
    },
    [getOutlineState],
  );

  const notifyTodoistSynced = useCallback((accountId: string, ok: boolean) => {
    if (todoistAccountRef.current !== accountId) {
      todoistAccountRef.current = accountId;
      todoistStateRef.current = createSyncChannelState();
    }
    const st = todoistStateRef.current;
    const now = Date.now();
    st.lastAttemptAt = now;
    if (ok) {
      st.lastSuccessAt = now;
      st.consecutiveFailures = 0;
    } else {
      st.consecutiveFailures += 1;
    }
  }, []);

  const runTrigger = useCallback(
    (trigger: SyncTrigger) => {
      const cur = optsRef.current;
      const isHidden = typeof document !== "undefined" ? document.hidden : false;
      const isOffline =
        typeof navigator !== "undefined" && typeof navigator.onLine === "boolean"
          ? !navigator.onLine
          : false;
      const now = Date.now();

      // Run Outline workspaces sequentially so concurrent syncs never collide.
      if (!outlineQueueBusyRef.current && cur.outlineWorkspaceIds.length > 0) {
        const eligibleWsIds = cur.outlineWorkspaceIds.filter((wsId) => {
          const st = getOutlineState(wsId);
          if (trigger === "online") {
            st.consecutiveFailures = 0;
          }
          return shouldRunBackgroundSync(st, trigger, now, {
            enabled: cur.enabled,
            isHidden,
            isOffline,
            isAuthExpired: cur.authExpiredWsIds.has(wsId),
            isUserEditing: cur.isUserEditing(),
            pollIntervalMs: cur.outlinePollMs,
            focusCooldownMs: cur.outlineFocusCooldownMs,
          });
        });

        if (eligibleWsIds.length > 0) {
          outlineQueueBusyRef.current = true;
          void (async () => {
            try {
              for (const wsId of eligibleWsIds) {
                const latest = optsRef.current;
                if (!latest.enabled || latest.authExpiredWsIds.has(wsId)) continue;
                const st = getOutlineState(wsId);
                st.inFlight = true;
                st.lastAttemptAt = Date.now();
                try {
                  const res = await latest.syncOutlineWorkspace(wsId);
                  if (res.ok) {
                    st.lastSuccessAt = Date.now();
                    st.consecutiveFailures = 0;
                  } else if (!res.authExpired) {
                    st.consecutiveFailures += 1;
                  }
                } catch {
                  st.consecutiveFailures += 1;
                } finally {
                  st.inFlight = false;
                }
              }
            } finally {
              outlineQueueBusyRef.current = false;
            }
          })();
        }
      }

      // Todoist runs independently of Outline.
      if (cur.taskAccountId) {
        const aid = cur.taskAccountId;
        const st = todoistStateRef.current;
        if (trigger === "online") {
          st.consecutiveFailures = 0;
        }
        const canRunTodoist = shouldRunBackgroundSync(st, trigger, now, {
          enabled: cur.enabled,
          isHidden,
          isOffline,
          isAuthExpired: cur.taskAuthExpired,
          isUserEditing: false,
          pollIntervalMs: cur.todoistPollMs,
          focusCooldownMs: cur.todoistFocusCooldownMs,
        });
        if (canRunTodoist) {
          st.inFlight = true;
          st.lastAttemptAt = Date.now();
          void (async () => {
            try {
              const res = await optsRef.current.syncTodoistAccount(aid);
              if (res.ok) {
                st.lastSuccessAt = Date.now();
                st.consecutiveFailures = 0;
              } else if (!res.authExpired) {
                st.consecutiveFailures += 1;
              }
            } catch {
              st.consecutiveFailures += 1;
            } finally {
              st.inFlight = false;
            }
          })();
        }
      }
    },
    [getOutlineState],
  );

  // Schedule one-time silent launch sync once enabled and at least one remote target exists.
  const hasTargets = outlineWorkspaceIds.length > 0 || Boolean(taskAccountId);
  useEffect(() => {
    if (!enabled || !hasTargets || launchDoneRef.current) return;
    const timer = window.setTimeout(() => {
      launchDoneRef.current = true;
      runTrigger("launch");
    }, launchDelayMs);
    return () => window.clearTimeout(timer);
  }, [enabled, hasTargets, launchDelayMs, runTrigger]);

  // Foreground focus / visibility / online / periodic poll listeners.
  useEffect(() => {
    if (!enabled) return;

    const onFocus = () => runTrigger("focus");
    const onVisibility = () => {
      if (!document.hidden) runTrigger("focus");
    };
    const onOnline = () => runTrigger("online");

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    const interval = window.setInterval(() => runTrigger("poll"), pollTickMs);

    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      window.clearInterval(interval);
    };
  }, [enabled, pollTickMs, runTrigger]);

  return { notifyOutlineSynced, notifyTodoistSynced };
}
