import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactCompiler: true,
  // PLAT-033: the connector's approval page must never sit inside another site's frame.
  headers: async () => [
    {
      source: "/oauth/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      ],
    },
  ],
};

export default nextConfig;
