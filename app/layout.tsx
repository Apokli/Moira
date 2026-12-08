import type { Metadata } from "next";
import type { ReactNode } from "react";

import CharacterLibraryProvider from "@/components/CharacterLibraryContext";
import SideRail from "@/components/SideRail";

import "./globals.css";

export const metadata: Metadata = {
  title: "Moira",
  description: "一个由选择推进的互动小说。",
};

export default function RootLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <html lang="zh">
      <body>
        <CharacterLibraryProvider>
          <SideRail />
          <div className="sm:pl-16">{children}</div>
        </CharacterLibraryProvider>
      </body>
    </html>
  );
}
