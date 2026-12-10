import { Suspense } from "react";
import { GifDownloader } from "@/components/gif-downloader";

interface HomePageProps {
  searchParams: Promise<{ url?: string; id?: string }>;
}

async function HomeContent({ searchParams }: HomePageProps) {
  const params = await searchParams;
  const initialInput = params.url ?? params.id ?? "";

  return <GifDownloader initialInput={initialInput} />;
}

export default function HomePage({ searchParams }: HomePageProps) {
  return (
    <Suspense fallback={<GifDownloader />}>
      <HomeContent searchParams={searchParams} />
    </Suspense>
  );
}
