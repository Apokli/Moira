import type { ReactNode } from "react";

/** 与场景页一致的窄栏布局，用于载入中与空状态。 */
export default function PageShell({ children }: { children: ReactNode }) {
  return (
    <main className="flex min-h-dvh w-full justify-center px-5 py-10 sm:py-20">
      <div className="w-full max-w-[32em]">{children}</div>
    </main>
  );
}
