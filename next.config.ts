import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 不让 Next 往仓库里写工具说明文件：AGENTS.md 由我们自己维护。
  // agentRules 控制 "agent rules" 块（Next 版本说明等）。
  agentRules: false,
  experimental: {
    // `next dev` 默认还会往仓库根 AGENTS.md 追加 "Next.js upgrade reminders" 块。
    // 实测（2026-12-08, Next 16.5.1）：删掉这一行，每次 next dev 都会重新生成该文件。
    // 代价：Next 的升级提醒不再自动出现；依赖版本固定，升级由我们显式决定。
    agentUpgrade: false,
  },
};

export default nextConfig;
