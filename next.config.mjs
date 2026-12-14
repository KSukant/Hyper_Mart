/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  images: { unoptimized: true },
  devIndicators: false,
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
