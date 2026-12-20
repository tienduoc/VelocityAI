/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ["@repo/services"],
  // @react-pdf/renderer ships wasm/native layout bits — keep it external so Next
  // requires it at runtime instead of bundling it. The Redis (ioredis) and SMTP
  // (nodemailer) clients use Node sockets, so they stay external too.
  serverExternalPackages: ["@react-pdf/renderer", "ioredis", "nodemailer"],
  images: {
    remotePatterns: [
      // Google OAuth avatars
      { protocol: "https", hostname: "lh3.googleusercontent.com" },
      // GitHub OAuth avatars
      { protocol: "https", hostname: "avatars.githubusercontent.com" },
      // Generic fallback for any https avatar URL
      { protocol: "https", hostname: "**.googleusercontent.com" },
    ],
  },
};

export default nextConfig;
