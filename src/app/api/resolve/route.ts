import { NextRequest, NextResponse } from "next/server";
import { parseTweetId, resolveTweetMedia } from "@/lib/x-resolver";

export async function GET(request: NextRequest) {
  const rawInput =
    request.nextUrl.searchParams.get("url") ??
    request.nextUrl.searchParams.get("id") ??
    "";

  const tweetId = parseTweetId(rawInput);

  if (!tweetId) {
    return NextResponse.json(
      {
        error:
          "Please paste a valid X (Twitter) post URL, e.g. https://x.com/user/status/1234567890",
      },
      { status: 400 }
    );
  }

  const tweet = await resolveTweetMedia(tweetId);

  if (!tweet) {
    return NextResponse.json(
      {
        error:
          "Could not load this post. It may be private, deleted, age-restricted, or temporarily unavailable.",
      },
      { status: 404 }
    );
  }

  if (tweet.media.length === 0) {
    return NextResponse.json(
      {
        error: "This post does not contain a GIF or video.",
        tweet,
      },
      { status: 422 }
    );
  }

  return NextResponse.json(tweet, {
    status: 200,
    headers: {
      "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400",
    },
  });
}
