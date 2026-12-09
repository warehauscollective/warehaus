/**
 * The commit this build came from, so the Mac app window can tell when a newer
 * web Portal is live (Mac App Updates). Production builds only: a preview or
 * local build has none and never asks the Mac app to reload.
 */
const buildSha =
  process.env.NEXT_PUBLIC_PORTAL_BUILD_SHA?.trim() ||
  (process.env.VERCEL_ENV === 'production' ? process.env.VERCEL_GIT_COMMIT_SHA?.trim() : '') ||
  '';

/** @type {import('next').NextConfig} */
const nextConfig = {
  env: { NEXT_PUBLIC_PORTAL_BUILD_SHA: buildSha },
  transpilePackages: ['@warehaus/logic', '@warehaus/tokens', '@warehaus/ui'],
  async redirects() {
    return [
      // Home is `/` on this app (the portal. host). Nested /portal and
      // /dashboard paths are leftovers from the website URL mental model.
      { source: '/dashboard', destination: '/', permanent: true },
      { source: '/portal', destination: '/', permanent: false },
      { source: '/portal/:path*', destination: '/:path*', permanent: false },
    ];
  },
};

export default nextConfig;
