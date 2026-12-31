import { isTauri } from "./api";

export const UPDATE_LAUNCH_DELAY_MS = 4_000;
export const UPDATE_POLL_INTERVAL_MS = 60 * 60 * 1000;
export const UPDATE_FOCUS_COOLDOWN_MS = 30 * 60 * 1000;
export const UPDATE_TICK_MS = 10 * 60 * 1000;

export type UpdateCheckTrigger = "launch" | "focus" | "online" | "poll";

export type UpdateState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "up-to-date" }
  | { status: "available"; version: string; body: string | null }
  | { status: "downloading"; version: string; progress: number | null }
  | { status: "installing"; version: string }
  | { status: "error"; message: string };

export interface UpdateEligibilityOptions {
  status: UpdateState["status"];
  isHidden: boolean;
  isOffline: boolean;
  pollIntervalMs?: number;
  focusCooldownMs?: number;
}

export function shouldCheckForUpdates(
  trigger: UpdateCheckTrigger,
  now: number,
  lastCheckAt: number,
  opts: UpdateEligibilityOptions,
): boolean {
  if (
    opts.isHidden ||
    opts.isOffline ||
    opts.status === "checking" ||
    opts.status === "available" ||
    opts.status === "downloading" ||
    opts.status === "installing"
  ) {
    return false;
  }

  if (trigger === "launch") {
    return lastCheckAt === 0;
  }

  if (trigger === "focus" || trigger === "online") {
    const cooldown = opts.focusCooldownMs ?? UPDATE_FOCUS_COOLDOWN_MS;
    return lastCheckAt === 0 || now - lastCheckAt >= cooldown;
  }

  const pollInterval = opts.pollIntervalMs ?? UPDATE_POLL_INTERVAL_MS;
  return lastCheckAt === 0 || now - lastCheckAt >= pollInterval;
}

export interface AppUpdateHandle {
  version: string;
  body: string | null;
  install: (
    onProgress: (percent: number | null) => void,
    onInstalling: () => void,
  ) => Promise<void>;
  close: () => Promise<void>;
}

/**
 * Checks GitHub Releases (`latest.json`) via Tauri's signed updater plugin.
 * Safely returns `null` when running in browser preview or Vitest.
 */
export async function checkForAppUpdate(): Promise<AppUpdateHandle | null> {
  if (!isTauri) return null;

  const { check } = await import("@tauri-apps/plugin-updater");
  const update = await check();
  if (!update) return null;

  return {
    version: update.version,
    body: update.body ?? null,
    async install(onProgress, onInstalling) {
      let downloaded = 0;
      let totalLength = 0;

      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          totalLength = event.data.contentLength ?? 0;
          downloaded = 0;
          onProgress(totalLength > 0 ? 0 : null);
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
          if (totalLength > 0) {
            onProgress(Math.min(100, Math.round((downloaded / totalLength) * 100)));
          } else {
            onProgress(null);
          }
        } else if (event.event === "Finished") {
          onProgress(100);
          onInstalling();
        }
      });

      const { relaunch } = await import("@tauri-apps/plugin-process");
      await relaunch();
    },
    async close() {
      await update.close();
    },
  };
}
