"use client";

import * as React from "react";
import { EyeIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const SESSION_KEY = "xgif_visitor_counted";
const ABACUS_NAMESPACE = "xgif-downloader-yashng7";
const ABACUS_KEY = "visitors";

const numberFormatter = new Intl.NumberFormat("en-US");

export function VisitorCounter() {
  const [count, setCount] = React.useState<number | null>(null);
  const [loaded, setLoaded] = React.useState(false);
  const requestedRef = React.useRef(false);

  React.useEffect(() => {
    if (requestedRef.current) return;
    requestedRef.current = true;

    let cancelled = false;

    async function syncVisitors() {
      try {
        let alreadyCounted = false;
        try {
          alreadyCounted = window.sessionStorage.getItem(SESSION_KEY) === "1";
        } catch {
          // Ignore restricted storage environments
        }

        const action = alreadyCounted ? "get" : "hit";
        const res = await fetch(
          `https://abacus.jasoncameron.dev/${action}/${ABACUS_NAMESPACE}/${ABACUS_KEY}`,
          {
            cache: "no-store",
            signal: AbortSignal.timeout(6000),
          }
        );

        if (action === "get" && res.status === 404) {
          if (!cancelled) setCount(0);
          return;
        }

        if (!res.ok) return;
        const data = (await res.json()) as { value?: number };

        if (!alreadyCounted) {
          try {
            window.sessionStorage.setItem(SESSION_KEY, "1");
          } catch {
            // Ignore restricted storage environments
          }
        }

        if (
          !cancelled &&
          typeof data.value === "number" &&
          data.value >= 0
        ) {
          setCount(data.value);
        }
      } catch {
        // Silently hide badge if counter service is unreachable
      } finally {
        if (!cancelled) {
          setLoaded(true);
        }
      }
    }

    void syncVisitors();

    return () => {
      cancelled = true;
    };
  }, []);

  if (!loaded) {
    return <Skeleton className="h-6 w-14 rounded-full" />;
  }

  if (count === null) {
    return null;
  }

  const formatted = numberFormatter.format(count);

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Badge
            variant="secondary"
            className="h-6 cursor-default gap-1.5 px-2.5 font-mono text-xs tabular-nums"
            aria-label={`${formatted} site visitors`}
          />
        }
      >
        <EyeIcon className="size-3 text-muted-foreground" />
        <span>{formatted}</span>
      </TooltipTrigger>
      <TooltipContent>
        {formatted} {count === 1 ? "visitor" : "visitors"}
      </TooltipContent>
    </Tooltip>
  );
}
