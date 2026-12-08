"use client";

import { useEffect, useState, type ReactNode } from "react";

import SceneView from "@/components/SceneView";
import type { SceneId, Story } from "@/lib/story";
import { loadStory, type StoryLoadResult } from "@/lib/story-source";

/** 与场景页一致的窄栏布局，用于载入中与空状态。 */
function PageShell({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh w-full justify-center px-5 py-14 sm:py-20">
      <div className="w-full max-w-[32em]">{children}</div>
    </main>
  );
}

/** 故事加载成功后才挂载：场景状态从 story.start 开始，切换逻辑与之前一致。 */
function StoryPlayer({ story }: { story: Story }) {
  const [currentSceneId, setCurrentSceneId] = useState<SceneId>(story.start);
  const scene = story.scenes[currentSceneId];

  return <SceneView story={story} scene={scene} onChoose={setCurrentSceneId} />;
}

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
