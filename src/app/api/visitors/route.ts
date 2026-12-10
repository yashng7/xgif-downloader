import { NextResponse } from "next/server";

const REDIS_KEY = "xgif:visitors:total";
const ABACUS_NAMESPACE = "xgif-downloader-yashng7";
const ABACUS_KEY = "visitors";

function getUpstashConfig(): { url: string; token: string } | null {
  const url =
    process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL;
  const token =
    process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN;
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ""), token };
}

async function queryUpstash(
  command: "get" | "incr"
): Promise<number | null> {
  const cfg = getUpstashConfig();
  if (!cfg) return null;

  const res = await fetch(
    `${cfg.url}/${command}/${encodeURIComponent(REDIS_KEY)}`,
    {
      method: command === "incr" ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
      },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    }
  );

  if (!res.ok) return null;
  const data = (await res.json()) as { result?: number | string | null };
  const parsed = Number(data.result ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}

async function queryAbacus(action: "get" | "hit"): Promise<number | null> {
  const res = await fetch(
    `https://abacus.jasoncameron.dev/${action}/${ABACUS_NAMESPACE}/${ABACUS_KEY}`,
    {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    }
  );

  if (action === "get" && res.status === 404) {
    return 0;
  }

  if (!res.ok) return null;
  const data = (await res.json()) as { value?: number };
  return typeof data.value === "number" && data.value >= 0 ? data.value : 0;
}

async function readOrIncrement(mode: "get" | "incr"): Promise<number | null> {
  try {
    const upstashValue = await queryUpstash(mode);
    if (upstashValue !== null) return upstashValue;
  } catch {
    // Fall through to Abacus
  }

  try {
    return await queryAbacus(mode === "incr" ? "hit" : "get");
  } catch {
    return null;
  }
}

export async function GET() {
  const count = await readOrIncrement("get");
  if (count === null) {
    return NextResponse.json(
      { error: "Visitor counter unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    { count },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}

export async function POST() {
  const count = await readOrIncrement("incr");
  if (count === null) {
    return NextResponse.json(
      { error: "Visitor counter unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }

  return NextResponse.json(
    { count },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
