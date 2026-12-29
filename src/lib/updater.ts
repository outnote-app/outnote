import { isTauri } from "./api";

export type UpdateState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "up-to-date" }
  | { status: "available"; version: string; body: string | null }
  | { status: "downloading"; version: string; progress: number | null }
  | { status: "installing"; version: string }
  | { status: "error"; message: string };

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
