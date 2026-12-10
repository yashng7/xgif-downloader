"use client";

import * as React from "react";
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  CheckIcon,
  ClipboardPasteIcon,
  DownloadIcon,
  FilmIcon,
  Link2Icon,
  Loader2Icon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Progress,
  ProgressLabel,
  ProgressValue,
} from "@/components/ui/progress";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { ThemeToggle } from "@/components/theme-toggle";
import { VisitorCounter } from "@/components/visitor-counter";
import {
  GIF_PRESETS,
  MAX_GIF_DURATION_SEC,
  convertMp4ToGif,
  formatBytes,
  triggerBrowserDownload,
  type GifConversionResult,
  type GifQualityPreset,
} from "@/lib/mp4-to-gif";
import { parseTweetId, type ResolvedMedia, type ResolvedTweet } from "@/lib/x-resolver";

interface GifDownloaderProps {
  initialInput?: string;
}

function buildProxyUrl(
  mediaUrl: string,
  options?: { download?: boolean; filename?: string }
): string {
  const params = new URLSearchParams({ url: mediaUrl });
  if (options?.download) {
    params.set("download", "1");
  }
  if (options?.filename) {
    params.set("filename", options.filename);
  }
  return `/api/media?${params.toString()}`;
}

export function GifDownloader({ initialInput = "" }: GifDownloaderProps) {
  const [input, setInput] = React.useState(initialInput);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [tweet, setTweet] = React.useState<ResolvedTweet | null>(null);
  const [selectedIndex, setSelectedIndex] = React.useState("0");
  const [preset, setPreset] = React.useState<GifQualityPreset>("standard");

  // GIF conversion state
  const [converting, setConverting] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const [stage, setStage] = React.useState("");
  const [copiedLink, setCopiedLink] = React.useState(false);

  const abortRef = React.useRef<AbortController | null>(null);
  const [gifCache, setGifCache] = React.useState<
    Record<string, GifConversionResult>
  >({});
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  const activeMedia: ResolvedMedia | null = React.useMemo(() => {
    if (!tweet || tweet.media.length === 0) return null;
    const idx = Number(selectedIndex) || 0;
    return tweet.media[idx] ?? tweet.media[0];
  }, [tweet, selectedIndex]);

  const cancelConversion = React.useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setConverting(false);
    setProgress(0);
    setStage("");
  }, []);

  const resolveUrl = React.useCallback(
    async (raw: string) => {
      const value = raw.trim();
      if (!value) {
        setError("Paste an X post link to get started.");
        return;
      }

      if (!parseTweetId(value)) {
        setError(
          "That doesn't look like an X post URL. Try pasting a link like https://x.com/user/status/1234567890"
        );
        return;
      }

      cancelConversion();
      setLoading(true);
      setError(null);
      setTweet(null);
      setSelectedIndex("0");

      try {
        const res = await fetch(
          `/api/resolve?url=${encodeURIComponent(value)}`
        );
        const data = await res.json();

        if (!res.ok) {
          setError(data?.error ?? "Unable to load media from this post.");
          return;
        }

        setTweet(data as ResolvedTweet);
      } catch {
        setError("Network error while fetching post. Please try again.");
      } finally {
        setLoading(false);
      }
    },
    [cancelConversion]
  );

  // Auto-resolve when opened via URL-swap route (/user/status/id) or ?url=
  const hasAutoFetchedRef = React.useRef(false);
  React.useEffect(() => {
    if (initialInput && !hasAutoFetchedRef.current) {
      hasAutoFetchedRef.current = true;
      void resolveUrl(initialInput);
    }
  }, [initialInput, resolveUrl]);

  // Abort ongoing conversion on unmount
  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void resolveUrl(input);
  };

  const handlePasteClipboard = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        toast.info("Clipboard is empty");
        return;
      }
      setInput(text);
      if (parseTweetId(text)) {
        void resolveUrl(text);
      } else {
        inputRef.current?.focus();
      }
    } catch {
      toast.error("Clipboard access blocked — paste directly into the input");
      inputRef.current?.focus();
    }
  };

  const handleInputPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text").trim();
    if (parseTweetId(pasted)) {
      e.preventDefault();
      setInput(pasted);
      void resolveUrl(pasted);
    }
  };

  const handleClear = () => {
    cancelConversion();
    setInput("");
    setError(null);
    setTweet(null);
    inputRef.current?.focus();
  };

  const handleDownloadGif = async () => {
    if (!tweet || !activeMedia || converting) return;

    const filename = `${tweet.author.handle}-${tweet.id}.gif`;
    const cacheKey = `${activeMedia.mp4Url}::${preset}`;
    const cached = gifCache[cacheKey];

    if (cached) {
      triggerBrowserDownload(cached.blob, filename);
      toast.success(`Downloaded GIF (${formatBytes(cached.sizeBytes)})`);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setConverting(true);
    setProgress(5);
    setStage("Fetching video…");

    try {
      const result = await convertMp4ToGif({
        proxiedMp4Url: buildProxyUrl(activeMedia.mp4Url),
        preset,
        signal: controller.signal,
        onProgress: (pct, label) => {
          setProgress(pct);
          setStage(label);
        },
      });

      setGifCache((prev) => ({ ...prev, [cacheKey]: result }));
      triggerBrowserDownload(result.blob, filename);

      toast.success(
        result.capped
          ? `Downloaded first ${MAX_GIF_DURATION_SEC}s as GIF (${formatBytes(result.sizeBytes)})`
          : `Downloaded GIF (${formatBytes(result.sizeBytes)})`
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        toast.info("GIF conversion cancelled");
      } else {
        toast.error(
          err instanceof Error
            ? err.message
            : "GIF conversion failed. Try downloading the MP4 instead."
        );
      }
    } finally {
      abortRef.current = null;
      setConverting(false);
    }
  };

  const handleDownloadMp4 = () => {
    if (!tweet || !activeMedia) return;
    const filename = `${tweet.author.handle}-${tweet.id}.mp4`;
    const href = buildProxyUrl(activeMedia.mp4Url, {
      download: true,
      filename,
    });
    const a = document.createElement("a");
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    toast.success("Downloading MP4");
  };

  const handleCopyDirectLink = async () => {
    if (!activeMedia) return;
    try {
      await navigator.clipboard.writeText(activeMedia.mp4Url);
      setCopiedLink(true);
      toast.success("Direct media link copied");
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      toast.error("Could not copy link");
    }
  };

  const cachedGif = activeMedia
    ? gifCache[`${activeMedia.mp4Url}::${preset}`]
    : undefined;

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      {/* Minimal Header */}
      <header className="mx-auto flex w-full max-w-xl items-center justify-between px-4 py-5">
        <button
          type="button"
          onClick={handleClear}
          className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight transition-opacity hover:opacity-80"
        >
          <span className="flex size-6 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <SparklesIcon className="size-3.5" />
          </span>
          <span>xgif</span>
        </button>

        <div className="flex items-center gap-2">
          <VisitorCounter />
          <ThemeToggle />
        </div>
      </header>

      {/* Main Centered Content */}
      <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-4 pb-16 pt-6">
        <div className="space-y-6">
          {/* Hero */}
          <div className="space-y-1.5">
            <h1 className="text-2xl font-semibold tracking-tight">
              Download X GIFs
            </h1>
            <p className="text-sm text-muted-foreground">
              Paste any X post link to save as a real{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">
                .gif
              </code>{" "}
              or{" "}
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs text-foreground">
                .mp4
              </code>
              . Converted locally in your browser.
            </p>
          </div>

          {/* Search / Paste Bar */}
          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <div className="relative flex-1">
              <Input
                ref={inputRef}
                type="text"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://x.com/user/status/..."
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={handleInputPaste}
                className="h-10 pr-9"
                aria-label="X post URL"
              />
              {input ? (
                <button
                  type="button"
                  onClick={handleClear}
                  aria-label="Clear URL"
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground transition-colors hover:text-foreground"
                >
                  <XIcon className="size-3.5" />
                </button>
              ) : (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        onClick={handlePasteClipboard}
                        aria-label="Paste from clipboard"
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-sm p-1 text-muted-foreground transition-colors hover:text-foreground"
                      />
                    }
                  >
                    <ClipboardPasteIcon className="size-3.5" />
                  </TooltipTrigger>
                  <TooltipContent>Paste link</TooltipContent>
                </Tooltip>
              )}
            </div>

            <Button
              type="submit"
              size="lg"
              className="h-10 px-4"
              disabled={loading || !input.trim()}
            >
              {loading ? (
                <>
                  <Loader2Icon className="size-4 animate-spin" />
                  <span>Fetching</span>
                </>
              ) : (
                <span>Get GIF</span>
              )}
            </Button>
          </form>

          {/* Error Alert */}
          {error && (
            <Alert variant="destructive">
              <AlertCircleIcon className="size-4" />
              <AlertTitle>Couldn&apos;t load media</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {/* Loading Skeleton */}
          {loading && (
            <Card>
              <CardHeader>
                <div className="space-y-2">
                  <Skeleton className="h-4 w-36" />
                  <Skeleton className="h-3 w-24" />
                </div>
              </CardHeader>
              <CardContent>
                <Skeleton className="aspect-video w-full rounded-lg" />
              </CardContent>
              <CardFooter className="gap-2">
                <Skeleton className="h-9 flex-1 rounded-lg" />
                <Skeleton className="h-9 w-24 rounded-lg" />
                <Skeleton className="h-9 w-28 rounded-lg" />
              </CardFooter>
            </Card>
          )}

          {/* Result Card */}
          {tweet && activeMedia && !loading && (
            <Card>
              <CardHeader>
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <CardTitle className="truncate">
                      {tweet.author.name}
                    </CardTitle>
                    <Badge variant="secondary">
                      {activeMedia.type === "gif" ? "GIF" : "Video"}
                    </Badge>
                    {activeMedia.width && activeMedia.height && (
                      <Badge variant="outline" className="font-mono text-[11px]">
                        {activeMedia.width}×{activeMedia.height}
                      </Badge>
                    )}
                    {typeof activeMedia.durationSec === "number" && (
                      <Badge variant="outline" className="font-mono text-[11px]">
                        {activeMedia.durationSec}s
                      </Badge>
                    )}
                  </div>
                  <CardDescription className="truncate">
                    @{tweet.author.handle}
                  </CardDescription>
                </div>

                <CardAction>
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          nativeButton={false}
                          render={
                            <a
                              href={tweet.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label="Open original post on X"
                            />
                          }
                        />
                      }
                    >
                      <ArrowUpRightIcon className="size-4" />
                    </TooltipTrigger>
                    <TooltipContent>Open on X</TooltipContent>
                  </Tooltip>
                </CardAction>
              </CardHeader>

              <CardContent className="space-y-3">
                {tweet.media.length > 1 && (
                  <Tabs
                    value={selectedIndex}
                    onValueChange={(val) => {
                      cancelConversion();
                      setSelectedIndex(String(val));
                    }}
                  >
                    <TabsList>
                      {tweet.media.map((item, idx) => (
                        <TabsTrigger key={item.id} value={String(idx)}>
                          {item.type === "gif" ? "GIF" : "Video"} {idx + 1}
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                )}

                <div className="overflow-hidden rounded-lg border bg-muted/30">
                  <video
                    key={activeMedia.mp4Url}
                    src={buildProxyUrl(activeMedia.mp4Url)}
                    poster={
                      activeMedia.thumbnailUrl
                        ? buildProxyUrl(activeMedia.thumbnailUrl)
                        : undefined
                    }
                    autoPlay
                    loop
                    muted
                    playsInline
                    controls={activeMedia.type === "video"}
                    className="mx-auto max-h-[420px] w-full object-contain"
                  />
                </div>

                {activeMedia.type === "video" &&
                  (activeMedia.durationSec ?? 0) > MAX_GIF_DURATION_SEC && (
                    <p className="text-xs text-muted-foreground">
                      GIF export converts the first {MAX_GIF_DURATION_SEC}s. Use
                      MP4 for the full video.
                    </p>
                  )}
              </CardContent>

              <CardFooter className="flex-col items-stretch gap-3">
                {converting && (
                  <div className="flex items-center gap-3">
                    <Progress value={progress} className="flex-1 gap-1.5">
                      <ProgressLabel className="text-xs font-normal text-muted-foreground">
                        {stage}
                      </ProgressLabel>
                      <ProgressValue className="text-xs" />
                    </Progress>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={cancelConversion}
                    >
                      Cancel
                    </Button>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="lg"
                    className="flex-1"
                    onClick={handleDownloadGif}
                    disabled={converting}
                  >
                    {converting ? (
                      <>
                        <Loader2Icon className="size-4 animate-spin" />
                        <span>Converting…</span>
                      </>
                    ) : (
                      <>
                        <DownloadIcon className="size-4" />
                        <span>
                          Download GIF
                          {cachedGif ? ` (${formatBytes(cachedGif.sizeBytes)})` : ""}
                        </span>
                      </>
                    )}
                  </Button>

                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={handleDownloadMp4}
                  >
                    <FilmIcon className="size-4" />
                    <span>MP4</span>
                  </Button>

                  <Select
                    value={preset}
                    onValueChange={(val) => {
                      if (val === "compact" || val === "standard" || val === "hd") {
                        setPreset(val);
                      }
                    }}
                    disabled={converting}
                  >
                    <SelectTrigger
                      size="default"
                      className="h-9 min-w-[112px]"
                      aria-label="GIF quality"
                    >
                      <SelectValue>{GIF_PRESETS[preset].label}</SelectValue>
                    </SelectTrigger>
                    <SelectContent align="end">
                      {(
                        Object.entries(GIF_PRESETS) as Array<
                          [GifQualityPreset, (typeof GIF_PRESETS)[GifQualityPreset]]
                        >
                      ).map(([key, cfg]) => (
                        <SelectItem key={key} value={key}>
                          <span>{cfg.label}</span>
                          <span className="ml-1 text-xs text-muted-foreground">
                            {cfg.description}
                          </span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>

                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-lg"
                          onClick={handleCopyDirectLink}
                          aria-label="Copy direct MP4 URL"
                        />
                      }
                    >
                      {copiedLink ? (
                        <CheckIcon className="size-4" />
                      ) : (
                        <Link2Icon className="size-4" />
                      )}
                    </TooltipTrigger>
                    <TooltipContent>Copy direct link</TooltipContent>
                  </Tooltip>
                </div>
              </CardFooter>
            </Card>
          )}
        </div>
      </main>

      {/* Subtle Footer */}
      <footer className="mx-auto w-full max-w-xl px-4 pb-6">
        <Separator className="mb-4" />
        <p className="text-center text-xs text-muted-foreground">
          Tip: Replace{" "}
          <span className="font-mono text-foreground">x.com</span> with this
          site&apos;s domain in any post URL to open it directly.
        </p>
      </footer>
    </div>
  );
}
