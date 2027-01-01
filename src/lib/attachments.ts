import { api } from "./api";

const dataUrlCache = new Map<string, string>();
const inFlight = new Map<string, Promise<string>>();

const IMAGE_EXTENSION_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i;

const EXT_MIME_MAP: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  json: "application/json",
  zip: "application/zip",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

export function inferMimeType(file: Pick<File, "name" | "type">): string {
  if (file.type && file.type.trim().length > 0) {
    return file.type;
  }
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXT_MIME_MAP[ext] ?? "application/octet-stream";
}

export function isImageFile(file: Pick<File, "name" | "type">): boolean {
  if (file.type && file.type.toLowerCase().startsWith("image/")) {
    return true;
  }
  return IMAGE_EXTENSION_RE.test(file.name || "");
}

/**
 * Produces clean, readable alt text from an uploaded filename while avoiding
 * redundant generic labels like "image.png" on pasted screenshots.
 */
export function cleanImageAlt(filename?: string | null): string {
  const raw = (filename || "").trim();
  if (!raw) return "";
  const lower = raw.toLowerCase();
  if (
    lower === "image.png" ||
    lower === "image.jpg" ||
    lower === "image.jpeg" ||
    lower === "pasted-image.png" ||
    lower === "blob"
  ) {
    return "";
  }
  return raw.replace(IMAGE_EXTENSION_RE, "");
}

export function primeAttachmentCache(
  workspaceId: string,
  url: string,
  dataUrl: string,
) {
  if (!workspaceId || !url || !dataUrl) return;
  dataUrlCache.set(`${workspaceId}:${url}`, dataUrl);
}

export function getCachedAttachmentSrc(
  workspaceId: string,
  url: string,
): string | null {
  if (!workspaceId || !url) return null;
  return dataUrlCache.get(`${workspaceId}:${url}`) ?? null;
}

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

export function fileToDataUrl(
  file: File | Blob,
): Promise<{ dataUrl: string; base64: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const idx = dataUrl.indexOf(",");
      resolve({
        dataUrl,
        base64: idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl,
      });
    };
    reader.onerror = () => reject(reader.error || new Error("Failed reading file"));
    reader.readAsDataURL(file);
  });
}

export async function fileToBase64(file: File | Blob): Promise<string> {
  const { base64 } = await fileToDataUrl(file);
  return base64;
}
