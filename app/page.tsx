"use client";

import { useState } from "react";

import SceneView from "@/components/SceneView";
import rawStory from "@/content/stories/moira-01.json";
import { parseStory, type SceneId } from "@/lib/story";

const story = parseStory(rawStory);

export default function ScenePage() {
  const [currentSceneId, setCurrentSceneId] = useState<SceneId>(story.start);
  const scene = story.scenes[currentSceneId];

  return <SceneView story={story} scene={scene} onChoose={setCurrentSceneId} />;
}
