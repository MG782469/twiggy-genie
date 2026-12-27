import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // PGlite (local dev database) ships a WASM file that must not be bundled.
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
};

export default nextConfig;
