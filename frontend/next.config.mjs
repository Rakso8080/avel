/** @type {import('next').NextConfig} */
const isTauri = process.env.TAURI_BUILD === "1";
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: { unoptimized: true },
  ...(isTauri ? { output: "export", trailingSlash: true } : {}),
};
export default nextConfig;
