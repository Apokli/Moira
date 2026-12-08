import type { Scene, SceneId, Story } from "@/lib/story";

interface SceneViewProps {
  story: Story;
  scene: Scene;
  notice?: string;
  onChoose: (next: SceneId) => void;
}

/** 渲染当前场景的段落与选项；空 choices 表示故事到此结束。 */
export default function SceneView({
  story,
  scene,
  notice,
  onChoose,
}: SceneViewProps) {
  return (
    <main className="flex min-h-dvh w-full justify-center px-5 py-10 sm:py-20">
      <article className="w-full max-w-[32em]">
        <header className="mb-10">
          <h1 className="font-serif text-[1.3rem] leading-snug font-semibold tracking-wide text-ink">
            {story.title}
          </h1>
          <div className="mt-4 h-px w-10 bg-line" aria-hidden="true" />
        </header>

        {notice ? (
          <p className="-mt-4 mb-8 text-xs leading-relaxed text-muted">
            {notice}
          </p>
        ) : null}

        <div className="space-y-[1.2em] text-[1.05rem] leading-[1.8] text-ink">
          {scene.text.map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </div>

        {scene.choices.length > 0 ? (
          <ul className="mt-10 space-y-3">
            {scene.choices.map((choice) => (
              <li key={choice.id}>
                <button
                  type="button"
                  onClick={() => onChoose(choice.next)}
                  className="group flex min-h-[44px] w-full items-center justify-between gap-4 rounded-md border border-line px-4 py-3 text-left font-serif text-[1rem] leading-relaxed text-ink transition-colors hover:border-accent/60 hover:bg-surface focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                >
                  <span>{choice.label}</span>
                  <span
                    aria-hidden="true"
                    className="text-muted transition-transform group-hover:translate-x-0.5"
                  >
                    →
                  </span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-12 border-t border-line pt-6 text-sm text-muted">
            故事到此为止
          </p>
        )}
      </article>
    </main>
  );
}
