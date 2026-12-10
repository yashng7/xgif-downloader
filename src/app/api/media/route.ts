import { NextRequest, NextResponse } from "next/server";
import { isAllowedMediaUrl } from "@/lib/x-resolver";

function sanitizeFilename(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 80);
  return cleaned || "xgif-download.mp4";
}

export async function GET(request: NextRequest) {
  const mediaUrl = request.nextUrl.searchParams.get("url") ?? "";
  const shouldDownload = request.nextUrl.searchParams.get("download") === "1";
  const rawFilename =
    request.nextUrl.searchParams.get("filename") ?? "xgif-download.mp4";

  if (!isAllowedMediaUrl(mediaUrl)) {
    return NextResponse.json(
      { error: "Unsupported media host." },
      { status: 400 }
    );
  }

  try {
    const upstream = await fetch(mediaUrl, {
      headers: {
        "User-Agent": "xgif-downloader/1.0",
      },
      signal: AbortSignal.timeout(15000),
    });

    if (!upstream.ok || !upstream.body) {
      return NextResponse.json(
        { error: "Failed to fetch media from X CDN." },
        { status: 502 }
      );
    }

    const contentType =
      upstream.headers.get("content-type") ?? "video/mp4";
    const contentLength = upstream.headers.get("content-length");

    const headers = new Headers({
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=86400, s-maxage=86400",
    });

    if (contentLength) {
      headers.set("Content-Length", contentLength);
    }

    if (shouldDownload) {
      headers.set(
        "Content-Disposition",
        `attachment; filename="${sanitizeFilename(rawFilename)}"`
      );
    }

    return new NextResponse(upstream.body, {
      status: 200,
      headers,
    });
  } catch {
    return NextResponse.json(
      { error: "Timed out while downloading media." },
      { status: 504 }
    );
  }
}
