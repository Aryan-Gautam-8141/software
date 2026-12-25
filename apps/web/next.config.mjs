/** @type {import('next').NextConfig} */
const isStaticExport = process.env.NEXT_EXPORT === 'true';

const nextConfig = {
  reactStrictMode: true,
  devIndicators: false,
  images: { unoptimized: true },
  ...(isStaticExport ? { output: 'export', trailingSlash: true } : {}),
};

export default nextConfig;
