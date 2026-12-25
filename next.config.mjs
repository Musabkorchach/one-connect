import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/** @type {import('next').NextConfig} */
const nextConfig = {
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  // Serve static HTML before the app shell so its login hooks never run for this pilot.
  async rewrites() {
    const identify = process.env.NEXT_PUBLIC_A2U_REPLACEMENT !== "1" && process.env.VERCEL_ENV === "preview" &&
      process.env.VERCEL_GIT_COMMIT_REF === "feat/a2u-restricted-multi-recipient-pilot";
    return {
      beforeFiles: identify ? [{ source: "/", destination: "/identify-recipient.html" }] : [],
      afterFiles: [],
      fallback: [],
    };
  },
  webpack(config) {
    config.resolve.alias = {
      ...config.resolve.alias,
      "@twilio/voice-sdk$": require.resolve("@twilio/voice-sdk"),
    };
    return config;
  },
};

export default nextConfig;