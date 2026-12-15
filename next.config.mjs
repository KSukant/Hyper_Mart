// Shared "now" for server render + first client render (see useNow in src/lib/hooks.ts).
// Set once on process.env so build workers (which inherit the env) all inline the same value.
process.env.NEXT_PUBLIC_RENDER_EPOCH ||= String(Math.floor(Date.now() / 60_000) * 60_000);

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  // Image optimisation is on: next/image serves resized AVIF/WebP per device.
  images: {
    formats: ["image/avif", "image/webp"],
    minimumCacheTTL: 60 * 60 * 24 * 30,
  },
  experimental: {
    optimizePackageImports: ["lucide-react", "framer-motion"],
  },
  devIndicators: false,
  env: { NEXT_PUBLIC_RENDER_EPOCH: process.env.NEXT_PUBLIC_RENDER_EPOCH },
  async redirects() {
    return [
      {
        source: "/category",
        destination: "/category/food",
        permanent: false,
      },
    ];
  },
};
export default nextConfig;
