"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV_ITEMS = [
  { href: "/", label: "读", title: "读故事", description: "读故事" },
  { href: "/create", label: "创", title: "创建故事", description: "创建故事" },
] as const;

function isActive(pathname: string | null, href: string): boolean {
  if (href === "/") {
    return pathname === "/";
  }
  return pathname === href || (pathname?.startsWith(`${href}/`) ?? false);
}

/**
 * 全局侧栏：桌面端是 64px 竖条，移动端变成左上角的两个小按钮。
 * 只负责导航与当前项高亮，内容区留白在根布局里统一处理。
 */
export default function SideRail() {
  const pathname = usePathname();

  return (
    <>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-16 flex-col border-r border-line bg-canvas sm:flex">
        <nav
          aria-label="主导航"
          className="flex flex-1 flex-col items-stretch gap-2 px-2 py-6"
        >
          {NAV_ITEMS.map((item) => {
            const active = isActive(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                title={item.title}
                aria-current={active ? "page" : undefined}
                className={`flex min-h-[48px] items-center justify-center rounded-md border-l-2 font-serif text-[0.95rem] transition-colors focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none ${
                  active
                    ? "border-accent bg-surface text-accent"
                    : "border-transparent text-muted hover:bg-surface hover:text-ink"
                }`}
              >
                <span aria-hidden="true">{item.label}</span>
                <span className="sr-only">{item.description}</span>
              </Link>
            );
          })}
        </nav>
      </aside>

      <nav
        aria-label="主导航"
        className="flex gap-2 border-b border-line px-3 py-3 sm:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const active = isActive(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              title={item.title}
              aria-current={active ? "page" : undefined}
              className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-md border bg-canvas px-3 font-serif text-[0.95rem] transition-colors focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none ${
                active
                  ? "border-accent text-accent"
                  : "border-line text-muted hover:text-ink"
              }`}
            >
              <span aria-hidden="true">{item.label}</span>
              <span className="sr-only">{item.description}</span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}
