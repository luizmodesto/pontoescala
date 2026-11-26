import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["@electric-sql/pglite", "pg", "web-push"],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
