"use client";

import { useEffect, useState } from "react";

import PageShell from "@/components/PageShell";
import StoryPlayer from "@/components/StoryPlayer";
import { loadStory, type StoryLoadResult } from "@/lib/story-source";

export default function ScenePage() {
  const [result, setResult] = useState<StoryLoadResult | null>(null);

  useEffect(() => {
    let cancelled = false;

    loadStory().then((loaded) => {
      if (!cancelled) {
        setResult(loaded);
      }
    });

    return () => {
      cancelled = true;
    };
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
          这里还没有载入故事。
        </p>
        <p className="mt-2 text-sm text-muted">
          故事文本不进仓库。把它放到 public/stories/moira-01.json 后刷新。
        </p>
      </PageShell>
    );
  }

  if (result.status === "invalid") {
    return (
      <PageShell>
        <p className="text-sm text-muted">故事数据有问题，请查看控制台。</p>
      </PageShell>
    );
  }

  return <StoryPlayer story={result.story} />;
}
