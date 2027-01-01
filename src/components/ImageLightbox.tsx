import React, { useEffect, useState } from "react";
import { ExternalLink, X } from "lucide-react";
import type { ImageLightboxState } from "../lib/imageExtension";

interface ImageLightboxProps {
  image: ImageLightboxState | null;
  onClose: () => void;
  onOpenExternal?: (rawSrc: string, alt: string) => void;
}

export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  image,
  onClose,
  onOpenExternal,
}) => {
  const [dims, setDims] = useState<{ w: number; h: number } | null>(null);

  useEffect(() => {
    setDims(null);
  }, [image?.src]);

  useEffect(() => {
    if (!image) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [image, onClose]);

  if (!image) return null;

  const caption = image.title || image.alt || "Image preview";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Image preview: ${caption}`}
      className="fixed inset-0 z-[95] flex flex-col items-center justify-center p-6"
      style={{
        background: "rgba(16, 15, 14, 0.84)",
        backdropFilter: "blur(6px)",
      }}
      onClick={onClose}
    >
      <div
        className="mb-4 flex max-w-[90vw] items-center gap-2 rounded-full px-3.5 py-1.5"
        style={{
          background: "rgba(28, 27, 26, 0.86)",
          border: "1px solid rgba(255, 255, 255, 0.12)",
          color: "#f2efe9",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <span className="max-w-[46vw] truncate text-[12.5px] font-medium">
          {caption}
        </span>
        {dims && (
          <span
            className="shrink-0 text-[11px] tabular-nums"
            style={{ color: "rgba(242, 239, 233, 0.62)" }}
          >
            {dims.w} × {dims.h}
          </span>
        )}
        {onOpenExternal && (
          <button
            type="button"
            onClick={() => onOpenExternal(image.rawSrc, caption)}
            title="Open image"
            aria-label="Open image"
            className="ml-1 inline-flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-white/15"
            style={{ color: "#f2efe9" }}
          >
            <ExternalLink size={13} />
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          title="Close preview (Esc)"
          aria-label="Close image preview"
          className="inline-flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-white/15"
          style={{ color: "#f2efe9" }}
        >
          <X size={14} />
        </button>
      </div>

      <img
        src={image.src}
        alt={image.alt}
        onClick={(e) => e.stopPropagation()}
        onLoad={(e) => {
          const el = e.currentTarget;
          if (el.naturalWidth > 0 && el.naturalHeight > 0) {
            setDims({ w: el.naturalWidth, h: el.naturalHeight });
          }
        }}
        className="max-h-[82vh] max-w-[92vw] rounded-xl object-contain"
        style={{
          boxShadow: "0 24px 64px rgba(0, 0, 0, 0.5)",
        }}
      />
    </div>
  );
};
