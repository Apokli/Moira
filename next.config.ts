import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // 不在仓库里生成 AGENTS.md 等工具说明文件，保持目录结构干净。
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
};

export default nextConfig;
