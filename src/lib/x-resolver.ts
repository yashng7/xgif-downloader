export interface ResolvedMedia {
  id: string;
  type: "gif" | "video";
  mp4Url: string;
  thumbnailUrl?: string;
  width?: number;
  height?: number;
  durationSec?: number;
}

export interface ResolvedTweet {
  id: string;
  text: string;
  url: string;
  author: {
    name: string;
    handle: string;
    avatarUrl?: string;
  };
  media: ResolvedMedia[];
  source: "syndication" | "fxtwitter" | "vxtwitter";
}

const ALLOWED_MEDIA_HOSTS = new Set([
  "video.twimg.com",
  "pbs.twimg.com",
]);

export function isAllowedMediaUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.protocol === "https:" &&
      ALLOWED_MEDIA_HOSTS.has(parsed.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

export function parseTweetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  // Bare numeric tweet ID
  if (/^\d{1,25}$/.test(trimmed)) {
    return trimmed;
  }

  // Match /status/<id> or /statuses/<id> from x.com, twitter.com, fxtwitter, vxtwitter, etc.
  const statusMatch = trimmed.match(/\/status(?:es)?\/(\d{1,25})/i);
  if (statusMatch?.[1]) {
    return statusMatch[1];
  }

  return null;
}

function computeSyndicationToken(id: string): string {
  return ((Number(id) / 1e15) * Math.PI)
    .toString(36)
    .replace(/(0+|\.)/g, "");
}

function pickBestMp4Variant(
  variants?: Array<{
    bitrate?: number;
    content_type?: string;
    type?: string;
    url?: string;
    src?: string;
  }>
): string | null {
  if (!variants || variants.length === 0) return null;

  const mp4s = variants
    .map((v) => ({
      url: v.url ?? v.src ?? "",
      contentType: v.content_type ?? v.type ?? "",
      bitrate: typeof v.bitrate === "number" ? v.bitrate : 0,
    }))
    .filter(
      (v) =>
        v.url &&
        (v.contentType.includes("mp4") || v.url.includes(".mp4")) &&
        isAllowedMediaUrl(v.url)
    );

  if (mp4s.length === 0) return null;

  mp4s.sort((a, b) => b.bitrate - a.bitrate);
  return mp4s[0].url;
}

interface SyndicationMediaDetail {
  id_str?: string;
  type?: string;
  media_url_https?: string;
  original_info?: { width?: number; height?: number };
  video_info?: {
    duration_millis?: number;
    variants?: Array<{
      bitrate?: number;
      content_type?: string;
      url?: string;
    }>;
  };
}

interface SyndicationResponse {
  id_str?: string;
  text?: string;
  user?: {
    name?: string;
    screen_name?: string;
    profile_image_url_https?: string;
  };
  mediaDetails?: SyndicationMediaDetail[];
  quoted_tweet?: SyndicationResponse;
}

function extractSyndicationMedia(data: SyndicationResponse): ResolvedMedia[] {
  const details = data.mediaDetails ?? [];
  const items: ResolvedMedia[] = [];

  for (let i = 0; i < details.length; i++) {
    const item = details[i];
    if (item.type !== "animated_gif" && item.type !== "video") continue;
    const mp4Url = pickBestMp4Variant(item.video_info?.variants);
    if (!mp4Url) continue;

    items.push({
      id: item.id_str ?? `${data.id_str ?? "media"}-${i}`,
      type: item.type === "animated_gif" ? "gif" : "video",
      mp4Url,
      thumbnailUrl:
        item.media_url_https && isAllowedMediaUrl(item.media_url_https)
          ? item.media_url_https
          : undefined,
      width: item.original_info?.width,
      height: item.original_info?.height,
      durationSec:
        typeof item.video_info?.duration_millis === "number"
          ? Math.round((item.video_info.duration_millis / 1000) * 10) / 10
          : undefined,
    });
  }

  return items;
}

async function fetchFromSyndication(id: string): Promise<ResolvedTweet | null> {
  const token = computeSyndicationToken(id);
  const url = `https://cdn.syndication.twimg.com/tweet-result?id=${encodeURIComponent(id)}&lang=en&token=${encodeURIComponent(token)}`;

  const res = await fetch(url, {
    headers: {
      "User-Agent": "xgif-downloader/1.0",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) return null;
  const data = (await res.json()) as SyndicationResponse;
  if (!data?.id_str) return null;

  let media = extractSyndicationMedia(data);
  if (media.length === 0 && data.quoted_tweet) {
    media = extractSyndicationMedia(data.quoted_tweet);
  }

  const handle = data.user?.screen_name ?? "unknown";
  return {
    id: data.id_str,
    text: data.text ?? "",
    url: `https://x.com/${handle}/status/${data.id_str}`,
    author: {
      name: data.user?.name ?? handle,
      handle,
      avatarUrl:
        data.user?.profile_image_url_https &&
        isAllowedMediaUrl(data.user.profile_image_url_https)
          ? data.user.profile_image_url_https
          : undefined,
    },
    media,
    source: "syndication",
  };
}

interface FxVideo {
  type?: string;
  url?: string;
  thumbnail_url?: string;
  width?: number;
  height?: number;
  duration?: number;
  variants?: Array<{
    bitrate?: number;
    content_type?: string;
    url?: string;
  }>;
}

interface FxTweet {
  id?: string;
  text?: string;
  url?: string;
  author?: {
    name?: string;
    screen_name?: string;
    avatar_url?: string;
  };
  media?: {
    videos?: FxVideo[];
    all?: FxVideo[];
  };
  quote?: FxTweet;
}

interface FxResponse {
  code?: number;
  tweet?: FxTweet | null;
}

function extractFxMedia(tweet: FxTweet): ResolvedMedia[] {
  const rawList = tweet.media?.videos ?? tweet.media?.all ?? [];
  const items: ResolvedMedia[] = [];

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    if (item.type !== "gif" && item.type !== "video") continue;

    const mp4Url =
      (item.url && isAllowedMediaUrl(item.url) ? item.url : null) ??
      pickBestMp4Variant(item.variants);
    if (!mp4Url) continue;

    items.push({
      id: `${tweet.id ?? "media"}-${i}`,
      type: item.type === "gif" ? "gif" : "video",
      mp4Url,
      thumbnailUrl:
        item.thumbnail_url && isAllowedMediaUrl(item.thumbnail_url)
          ? item.thumbnail_url
          : undefined,
      width: item.width,
      height: item.height,
      durationSec:
        typeof item.duration === "number"
          ? Math.round(item.duration * 10) / 10
          : undefined,
    });
  }

  return items;
}

async function fetchFromFxTwitter(id: string): Promise<ResolvedTweet | null> {
  const res = await fetch(`https://api.fxtwitter.com/status/${encodeURIComponent(id)}`, {
    headers: {
      "User-Agent": "xgif-downloader/1.0",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(8000),
  });

  if (!res.ok) return null;
  const data = (await res.json()) as FxResponse;
  const tweet = data?.tweet;
  if (!tweet?.id) return null;

  let media = extractFxMedia(tweet);
  if (media.length === 0 && tweet.quote) {
    media = extractFxMedia(tweet.quote);
  }

  const handle = tweet.author?.screen_name ?? "unknown";
  return {
    id: tweet.id,
    text: tweet.text ?? "",
    url: tweet.url ?? `https://x.com/${handle}/status/${tweet.id}`,
    author: {
      name: tweet.author?.name ?? handle,
      handle,
      avatarUrl:
        tweet.author?.avatar_url && isAllowedMediaUrl(tweet.author.avatar_url)
          ? tweet.author.avatar_url
          : undefined,
    },
    media,
    source: "fxtwitter",
  };
}

interface VxMediaExtended {
  type?: string;
  url?: string;
  thumbnail_url?: string;
  size?: { width?: number; height?: number };
  duration_millis?: number;
}

interface VxResponse {
  tweetID?: string;
  conversationID?: string;
  text?: string;
  tweetURL?: string;
  user_name?: string;
  user_screen_name?: string;
  user_profile_image_url?: string;
  media_extended?: VxMediaExtended[];
  qrt?: VxResponse | null;
}

function extractVxMedia(data: VxResponse, id: string): ResolvedMedia[] {
  const list = data.media_extended ?? [];
  const items: ResolvedMedia[] = [];

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    if (item.type !== "gif" && item.type !== "video") continue;
    if (!item.url || !isAllowedMediaUrl(item.url)) continue;

    items.push({
      id: `${id}-${i}`,
      type: item.type === "gif" ? "gif" : "video",
      mp4Url: item.url,
      thumbnailUrl:
        item.thumbnail_url && isAllowedMediaUrl(item.thumbnail_url)
          ? item.thumbnail_url
          : undefined,
      width: item.size?.width,
      height: item.size?.height,
      durationSec:
        typeof item.duration_millis === "number"
          ? Math.round((item.duration_millis / 1000) * 10) / 10
          : undefined,
    });
  }

  return items;
}

async function fetchFromVxTwitter(id: string): Promise<ResolvedTweet | null> {
  const res = await fetch(
    `https://api.vxtwitter.com/Twitter/status/${encodeURIComponent(id)}`,
    {
      headers: {
        "User-Agent": "xgif-downloader/1.0",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(8000),
    }
  );

  if (!res.ok) return null;
  const data = (await res.json()) as VxResponse;
  if (!data?.user_screen_name && !data?.tweetID) return null;

  const tweetId = data.tweetID ?? id;
  let media = extractVxMedia(data, tweetId);
  if (media.length === 0 && data.qrt) {
    media = extractVxMedia(data.qrt, data.qrt.tweetID ?? tweetId);
  }

  const handle = data.user_screen_name ?? "unknown";
  return {
    id: tweetId,
    text: data.text ?? "",
    url: data.tweetURL ?? `https://x.com/${handle}/status/${tweetId}`,
    author: {
      name: data.user_name ?? handle,
      handle,
      avatarUrl:
        data.user_profile_image_url &&
        isAllowedMediaUrl(data.user_profile_image_url)
          ? data.user_profile_image_url
          : undefined,
    },
    media,
    source: "vxtwitter",
  };
}

export async function resolveTweetMedia(
  id: string
): Promise<ResolvedTweet | null> {
  const providers = [
    fetchFromSyndication,
    fetchFromFxTwitter,
    fetchFromVxTwitter,
  ];

  let fallbackWithoutMedia: ResolvedTweet | null = null;

  for (const provider of providers) {
    try {
      const result = await provider(id);
      if (result) {
        if (result.media.length > 0) {
          return result;
        }
        if (!fallbackWithoutMedia) {
          fallbackWithoutMedia = result;
        }
      }
    } catch {
      // Try next provider
    }
  }

  return fallbackWithoutMedia;
}
