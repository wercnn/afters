import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Hide the Next dev badge so it does not appear in screenshots.
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  // The browser needs the public Supabase URL and anon key. They come from the same .env variables the
  // server uses, so there is one source of truth (no separate NEXT_PUBLIC_* entries to keep in sync).
  env: {
    NEXT_PUBLIC_SUPABASE_URL: process.env.SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY,
  },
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
