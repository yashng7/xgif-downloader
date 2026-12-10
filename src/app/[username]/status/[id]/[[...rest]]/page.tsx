import { Suspense } from "react";
import { GifDownloader } from "@/components/gif-downloader";

interface StatusPageProps {
  params: Promise<{ username: string; id: string }>;
}

async function StatusSwapContent({ params }: StatusPageProps) {
  const { username, id } = await params;
  const tweetUrl = `https://x.com/${username}/status/${id}`;

  return <GifDownloader initialInput={tweetUrl} />;
}

export default function StatusSwapPage({ params }: StatusPageProps) {
  return (
    <Suspense fallback={<GifDownloader />}>
      <StatusSwapContent params={params} />
    </Suspense>
  );
}
