import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@famsaving/engine'],
  serverExternalPackages: ['pg', 'exceljs', 'pdf-lib'],
  images: {
    unoptimized: true,
  },
};

export default nextConfig;
