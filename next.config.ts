import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image.
  output: "standalone",
  // Dynamic rendering for this logged-in app; see docs/DECISIONS.md.
  cacheComponents: false,
  poweredByHeader: false,
  serverExternalPackages: ["exceljs", "nodemailer"],
  images: { unoptimized: true },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
