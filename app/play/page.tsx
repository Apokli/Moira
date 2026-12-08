"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import PageShell from "@/components/PageShell";
import StoryPlayer from "@/components/StoryPlayer";
import {
  loadGenerated,
  type GeneratedLoadResult,
} from "@/lib/generated-storage";

const MOCK_NOTICE = "当前是离线示范模型，未调用真实模型。";

function PlayContent() {
  const searchParams = useSearchParams();
  const [result, setResult] = useState<GeneratedLoadResult | null>(null);

  useEffect(() => {
    const loaded = loadGenerated();
    if (loaded.status === "invalid") {
      console.error("生成的故事数据校验失败。");
    }
    setResult(loaded);
  }, []);

  if (result === null) {
    return (
      <PageShell>
        <p className="text-sm text-muted">正在载入…</p>
      </PageShell>
    );
  }

  if (result.status === "missing") {
    return (
      <PageShell>
        <p className="text-[1.05rem] leading-[1.8] text-ink">
          还没有生成的故事。
        </p>
        <p className="mt-2 text-sm text-muted">
          先在向导里写好世界与人物，再点「生成第一幕」。
        </p>
        <Link
          href="/create"
          className="mt-6 inline-flex min-h-[44px] items-center rounded-md border border-line px-4 text-sm text-ink transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
        >
          去创建
        </Link>
      </PageShell>
    );
  }

  if (result.status === "invalid") {
    return (
      <PageShell>
        <p className="text-[1.05rem] leading-[1.8] text-ink">
          生成的故事数据有问题。
        </p>
        <p className="mt-2 text-sm text-muted">
          回到创建页重新生成一次。
        </p>
        <Link
          href="/create"
          className="mt-6 inline-flex min-h-[44px] items-center rounded-md border border-line px-4 text-sm text-ink transition-colors hover:border-accent/60 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
        >
          回到创建
        </Link>
      </PageShell>
    );
  }

  const showMockNotice =
    searchParams.get("provider") === "mock" || result.story.id.startsWith("mock-");

  return (
    <StoryPlayer
      story={result.story}
      notice={showMockNotice ? MOCK_NOTICE : undefined}
    />
  );
}

export default function PlayPage() {
  return (
    <Suspense
      fallback={
        <PageShell>
          <p className="text-sm text-muted">正在载入…</p>
        </PageShell>
      }
    >
      <PlayContent />
    </Suspense>
  );
}
