import { api } from "./api";

const dataUrlCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();

export async function resolveAttachmentSrc(
  workspaceId: string,
  url: string,
): Promise<string> {
  if (!url || url.startsWith("data:") || url.startsWith("blob:")) {
    return url;
  }
  const key = `${workspaceId}:${url}`;
  const cached = dataUrlCache.get(key);
  if (cached) {
    return cached;
  }
  const existing = inFlight.get(key);
  if (existing) {
    return existing;
  }

  const promise = api
    .getAttachmentDataUrl(workspaceId, url)
    .then((resolved) => {
      dataUrlCache.set(key, resolved);
      inFlight.delete(key);
      return resolved;
    })
    .catch(() => {
      inFlight.delete(key);
      return url;
    });
  inFlight.set(key, promise);
  return promise;
}

export function clearAttachmentCache(workspaceId?: string) {
  if (!workspaceId) {
    dataUrlCache.clear();
    return;
  }
  const prefix = `${workspaceId}:`;
  for (const key of dataUrlCache.keys()) {
    if (key.startsWith(prefix)) {
      dataUrlCache.delete(key);
    }
  }
}

export function fileToBase64(file: File | Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error("Failed reading file"));
    reader.readAsDataURL(file);
  });
}
