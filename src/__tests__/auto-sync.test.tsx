import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_BACKOFF_MS,
  ONLINE_RECOVERY_COOLDOWN_MS,
  OUTLINE_FOCUS_COOLDOWN_MS,
  OUTLINE_POLL_INTERVAL_MS,
  TODOIST_FOCUS_COOLDOWN_MS,
  TODOIST_POLL_INTERVAL_MS,
  computeBackoffMs,
  createSyncChannelState,
  shouldRunBackgroundSync,
  useAutoSync,
} from "../lib/autoSync";

describe("OutNote v1.7.7 smart background auto-sync", () => {
  const baseOpts = {
    enabled: true,
    isHidden: false,
    isOffline: false,
    isAuthExpired: false,
    isUserEditing: false,
    pollIntervalMs: OUTLINE_POLL_INTERVAL_MS,
    focusCooldownMs: OUTLINE_FOCUS_COOLDOWN_MS,
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-30T17:00:00Z"));
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    Object.defineProperty(navigator, "onLine", { value: true, configurable: true });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("computes exponential backoff capped at 30 minutes", () => {
    expect(computeBackoffMs(60_000, 0)).toBe(0);
    expect(computeBackoffMs(60_000, 1)).toBe(60_000);
    expect(computeBackoffMs(60_000, 2)).toBe(120_000);
    expect(computeBackoffMs(60_000, 3)).toBe(240_000);
    expect(computeBackoffMs(4 * 60_000, 10)).toBe(MAX_BACKOFF_MS);
  });

  it("evaluates launch, focus cooldown, poll interval, editing, hidden, offline, and auth-expired guards", () => {
    const fresh = createSyncChannelState();
    expect(shouldRunBackgroundSync(fresh, "launch", 10_000, baseOpts)).toBe(true);
    expect(shouldRunBackgroundSync(fresh, "launch", 10_000, { ...baseOpts, enabled: false })).toBe(false);
    expect(shouldRunBackgroundSync(fresh, "launch", 10_000, { ...baseOpts, isHidden: true })).toBe(false);
    expect(shouldRunBackgroundSync(fresh, "launch", 10_000, { ...baseOpts, isOffline: true })).toBe(false);
    expect(shouldRunBackgroundSync(fresh, "launch", 10_000, { ...baseOpts, isAuthExpired: true })).toBe(false);
    expect(shouldRunBackgroundSync(fresh, "launch", 10_000, { ...baseOpts, isUserEditing: true })).toBe(false);

    const ran = { ...fresh, lastAttemptAt: 100_000, lastSuccessAt: 100_000 };
    expect(shouldRunBackgroundSync(ran, "launch", 200_000, baseOpts)).toBe(false);
    expect(shouldRunBackgroundSync(ran, "focus", 100_000 + OUTLINE_FOCUS_COOLDOWN_MS - 1, baseOpts)).toBe(false);
    expect(shouldRunBackgroundSync(ran, "focus", 100_000 + OUTLINE_FOCUS_COOLDOWN_MS, baseOpts)).toBe(true);
    expect(shouldRunBackgroundSync(ran, "poll", 100_000 + OUTLINE_POLL_INTERVAL_MS - 1, baseOpts)).toBe(false);
    expect(shouldRunBackgroundSync(ran, "poll", 100_000 + OUTLINE_POLL_INTERVAL_MS, baseOpts)).toBe(true);

    // Consecutive failures expand focus/poll interval via backoff, while online recovery bypasses backoff.
    const failed = { ...ran, consecutiveFailures: 2 };
    expect(shouldRunBackgroundSync(failed, "focus", 100_000 + OUTLINE_FOCUS_COOLDOWN_MS, baseOpts)).toBe(false);
    expect(shouldRunBackgroundSync(failed, "focus", 100_000 + 2 * OUTLINE_FOCUS_COOLDOWN_MS, baseOpts)).toBe(true);
    expect(shouldRunBackgroundSync(failed, "online", 100_000 + ONLINE_RECOVERY_COOLDOWN_MS, baseOpts)).toBe(true);

    const todoistOpts = {
      ...baseOpts,
      pollIntervalMs: TODOIST_POLL_INTERVAL_MS,
      focusCooldownMs: TODOIST_FOCUS_COOLDOWN_MS,
    };
    expect(shouldRunBackgroundSync(ran, "focus", 100_000 + TODOIST_FOCUS_COOLDOWN_MS, todoistOpts)).toBe(true);
    expect(shouldRunBackgroundSync(ran, "poll", 100_000 + TODOIST_POLL_INTERVAL_MS, todoistOpts)).toBe(true);
  });

  it("runs silent launch sync, respects focus cooldown, polls foreground intervals, pauses hidden/offline, and honors manual notify", async () => {
    const syncOutline = vi.fn().mockResolvedValue({ ok: true });
    const syncTodoist = vi.fn().mockResolvedValue({ ok: true });
    let editing = false;

    const { result, rerender } = renderHook(
      ({ enabled, authExpiredWsIds, taskAuthExpired }) =>
        useAutoSync({
          enabled,
          outlineWorkspaceIds: ["ws-1"],
          authExpiredWsIds,
          taskAccountId: "td-1",
          taskAuthExpired,
          isUserEditing: () => editing,
          syncOutlineWorkspace: syncOutline,
          syncTodoistAccount: syncTodoist,
          launchDelayMs: 2_500,
          pollTickMs: 30_000,
        }),
      {
        initialProps: {
          enabled: true,
          authExpiredWsIds: new Set<string>(),
          taskAuthExpired: false,
        },
      },
    );

    // Launch sync runs once after 2.5s
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_500);
    });
    expect(syncOutline).toHaveBeenCalledTimes(1);
    expect(syncTodoist).toHaveBeenCalledTimes(1);

    // Focus inside cooldown does NOT double-sync
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(syncOutline).toHaveBeenCalledTimes(1);
    expect(syncTodoist).toHaveBeenCalledTimes(1);

    // After 45s focus refreshes Todoist (45s cooldown) but NOT Outline (60s cooldown)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(45_000);
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(syncTodoist).toHaveBeenCalledTimes(2);
    expect(syncOutline).toHaveBeenCalledTimes(1);

    // After another 15s (60s total), Outline refreshes on focus too
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(syncOutline).toHaveBeenCalledTimes(2);

    // Manual sync resets cooldown
    act(() => {
      result.current.notifyOutlineSynced("ws-1", true);
      result.current.notifyTodoistSynced("td-1", true);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });
    expect(syncOutline).toHaveBeenCalledTimes(3);
    expect(syncTodoist).toHaveBeenCalledTimes(3);

    // Polling pauses while hidden
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5 * 60_000);
    });
    expect(syncOutline).toHaveBeenCalledTimes(3);
    expect(syncTodoist).toHaveBeenCalledTimes(3);

    // Back visible + user editing defers Outline while Todoist still syncs
    Object.defineProperty(document, "hidden", { value: false, configurable: true });
    editing = true;
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
    });
    expect(syncTodoist).toHaveBeenCalledTimes(4);
    expect(syncOutline).toHaveBeenCalledTimes(3);

    editing = false;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(syncOutline).toHaveBeenCalledTimes(4);

    // Online recovery bypasses failure backoff (after the 5s online-recovery guard)
    syncOutline.mockResolvedValueOnce({ ok: false });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4 * 60_000);
    });
    expect(syncOutline).toHaveBeenCalledTimes(5);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ONLINE_RECOVERY_COOLDOWN_MS);
      window.dispatchEvent(new Event("online"));
      await Promise.resolve();
    });
    expect(syncOutline).toHaveBeenCalledTimes(6);

    // Auth expired stops polling on that channel
    const outlineBeforeExpiry = syncOutline.mock.calls.length;
    const todoistBeforeExpiry = syncTodoist.mock.calls.length;
    rerender({
      enabled: true,
      authExpiredWsIds: new Set(["ws-1"]),
      taskAuthExpired: true,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });
    expect(syncOutline).toHaveBeenCalledTimes(outlineBeforeExpiry);
    expect(syncTodoist).toHaveBeenCalledTimes(todoistBeforeExpiry);

    // Turning autoSync off stops all background timers
    rerender({
      enabled: false,
      authExpiredWsIds: new Set<string>(),
      taskAuthExpired: false,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });
    expect(syncOutline).toHaveBeenCalledTimes(outlineBeforeExpiry);
    expect(syncTodoist).toHaveBeenCalledTimes(todoistBeforeExpiry);
  });
});
