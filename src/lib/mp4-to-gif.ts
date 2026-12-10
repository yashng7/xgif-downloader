import { GIFEncoder, quantize, applyPalette } from "gifenc";

export type GifQualityPreset = "compact" | "standard" | "hd";

export interface GifPresetConfig {
  label: string;
  description: string;
  maxWidth: number;
  fps: number;
  maxColors: number;
}

export const GIF_PRESETS: Record<GifQualityPreset, GifPresetConfig> = {
  compact: {
    label: "Compact",
    description: "320px · 12 fps",
    maxWidth: 320,
    fps: 12,
    maxColors: 128,
  },
  standard: {
    label: "Standard",
    description: "480px · 15 fps",
    maxWidth: 480,
    fps: 15,
    maxColors: 256,
  },
  hd: {
    label: "HD",
    description: "720px · 20 fps",
    maxWidth: 720,
    fps: 20,
    maxColors: 256,
  },
};

export const MAX_GIF_DURATION_SEC = 15;

export interface GifConversionResult {
  blob: Blob;
  sizeBytes: number;
  width: number;
  height: number;
  frameCount: number;
  capped: boolean;
}

function throwIfAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException("Conversion cancelled", "AbortError");
  }
}

function seekVideo(
  video: HTMLVideoElement,
  timeSec: number,
  signal?: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("Conversion cancelled", "AbortError"));
      return;
    }

    if (Math.abs(video.currentTime - timeSec) < 0.002 && video.readyState >= 2) {
      resolve();
      return;
    }

    let settled = false;

    const cleanup = () => {
      video.removeEventListener("seeked", onSeeked);
      video.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
      clearTimeout(timer);
    };

    const onSeeked = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("Failed to decode video frame."));
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DOMException("Conversion cancelled", "AbortError"));
    };

    // Safety timeout in case a browser drops a seeked event near EOF
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    }, 1500);

    video.addEventListener("seeked", onSeeked, { once: true });
    video.addEventListener("error", onError, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });

    video.currentTime = timeSec;
  });
}

function waitForLoadedData(
  video: HTMLVideoElement,
  signal?: AbortSignal
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (video.readyState >= 2 && Number.isFinite(video.duration)) {
      resolve();
      return;
    }

    const cleanup = () => {
      video.removeEventListener("loadeddata", onLoaded);
      video.removeEventListener("error", onError);
      signal?.removeEventListener("abort", onAbort);
    };

    const onLoaded = () => {
      cleanup();
      resolve();
    };

    const onError = () => {
      cleanup();
      reject(new Error("Browser could not decode this video."));
    };

    const onAbort = () => {
      cleanup();
      reject(new DOMException("Conversion cancelled", "AbortError"));
    };

    video.addEventListener("loadeddata", onLoaded, { once: true });
    video.addEventListener("error", onError, { once: true });
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function convertMp4ToGif(options: {
  mp4Url: string;
  preset: GifQualityPreset;
  onProgress?: (percent: number, stage: string) => void;
  signal?: AbortSignal;
}): Promise<GifConversionResult> {
  const { mp4Url, preset, onProgress, signal } = options;
  const config = GIF_PRESETS[preset];

  throwIfAborted(signal);
  onProgress?.(5, "Fetching video…");

  const res = await fetch(mp4Url, {
    mode: "cors",
    referrerPolicy: "no-referrer",
    signal,
  });
  if (!res.ok) {
    throw new Error("Could not download video for conversion.");
  }

  const mp4Blob = await res.blob();
  throwIfAborted(signal);
  onProgress?.(15, "Preparing frames…");

  const objectUrl = URL.createObjectURL(mp4Blob);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = objectUrl;

  try {
    video.load();
    await waitForLoadedData(video, signal);
    throwIfAborted(signal);

    const rawWidth = video.videoWidth || 480;
    const rawHeight = video.videoHeight || 270;
    const scale = Math.min(1, config.maxWidth / rawWidth);
    const width = Math.max(2, Math.round((rawWidth * scale) / 2) * 2);
    const height = Math.max(2, Math.round((rawHeight * scale) / 2) * 2);

    const rawDuration =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : 3;
    const capped = rawDuration > MAX_GIF_DURATION_SEC;
    const duration = Math.min(rawDuration, MAX_GIF_DURATION_SEC);

    const frameStep = 1 / config.fps;
    const totalFrames = Math.max(1, Math.floor(duration * config.fps));
    const delayMs = Math.round(1000 / config.fps);

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) {
      throw new Error("Canvas 2D context is unavailable.");
    }

    const gif = GIFEncoder();

    for (let i = 0; i < totalFrames; i++) {
      throwIfAborted(signal);

      const targetTime = Math.min(
        i * frameStep,
        Math.max(0, duration - 0.01)
      );
      await seekVideo(video, targetTime, signal);

      ctx.drawImage(video, 0, 0, width, height);
      const { data } = ctx.getImageData(0, 0, width, height);

      const palette = quantize(data, config.maxColors, { format: "rgb565" });
      const index = applyPalette(data, palette, "rgb565");

      gif.writeFrame(index, width, height, {
        palette,
        delay: delayMs,
        repeat: 0,
      });

      const pct = 15 + Math.round(((i + 1) / totalFrames) * 82);
      onProgress?.(
        Math.min(97, pct),
        `Encoding frame ${i + 1} / ${totalFrames}…`
      );

      // Yield briefly to keep UI progress bar & cancel button responsive
      await new Promise((r) => setTimeout(r, 0));
    }

    gif.finish();
    const bytes = gif.bytes();
    const gifBytes = new Uint8Array(bytes.byteLength);
    gifBytes.set(bytes);
    const blob = new Blob([gifBytes], { type: "image/gif" });

    onProgress?.(100, "Ready");

    return {
      blob,
      sizeBytes: blob.size,
      width,
      height,
      frameCount: totalFrames,
      capped,
    };
  } finally {
    video.pause();
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function triggerBrowserDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
