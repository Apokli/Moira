"use client";

import { useState } from "react";

import SceneView from "@/components/SceneView";
import type { SceneId, Story } from "@/lib/story";

interface StoryPlayerProps {
  story: Story;
  /** 可选的一行说明，例如离线示范提示；不传时行为与之前完全一致。 */
  notice?: string;
}

/** 故事加载成功后才挂载：场景状态从 story.start 开始，切换逻辑与之前一致。 */
export default function StoryPlayer({ story, notice }: StoryPlayerProps) {
  const [currentSceneId, setCurrentSceneId] = useState<SceneId>(story.start);
  const scene = story.scenes[currentSceneId];

  return (
    <SceneView
      story={story}
      scene={scene}
      notice={notice}
      onChoose={setCurrentSceneId}
    />
  );
}
