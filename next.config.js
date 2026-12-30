'use strict';

const { withSentryConfig } = require('@sentry/nextjs/config');
const withBundleAnalyzer = require('@next/bundle-analyzer')({
  enabled: process.env.ANALYZE === 'true',
});

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The type check and the lint run in CI on every PR (.github/workflows/ci.yml: `tsc --noEmit`, `npm test`). Next's
  // own pass over the same files during `next build` is a second copy of it, and on Vercel's 8 GB build machine it
  // was the step that ran 22 minutes and was killed for memory (Production build of c3e648a, "SIGKILL", 2026-11-20).
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
  // Sentry (docs/SENTRY.md): the release is the git commit SHA and the
  // environment is Vercel's, both read at build time (Vercel sets them for every
  // build). Inlined into the bundles; empty / 'development' locally.
  env: {
    NEXT_PUBLIC_SENTRY_RELEASE: process.env.VERCEL_GIT_COMMIT_SHA || '',
    NEXT_PUBLIC_SENTRY_ENVIRONMENT: process.env.VERCEL_ENV || 'development',
  },
  // Verification builds set NEXT_DIST_DIR so they never clobber the dev
  // server's .next (which caused recurring "Internal Server Error" locally).
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // Keep jsdom (and its dependents) OUT of the server bundle. When webpack
  // inlines jsdom, its xhr-sync-worker script self-executes with a
  // process.stdin listener — on serverless (Vercel) stdin is empty/closed,
  // JSON.parse('') throws an uncaughtException, and every API route grouped
  // into that lambda returns an empty 500. Externalized, jsdom loads from
  // node_modules and spawns its worker as a real child process only if used.
  // Title, description and canonical go in <head> for every visitor. By default Next streams them into <body> on
  // pages rendered per request (the home page) for anything it does not list as a limited crawler, and AI crawlers
  // such as GPTBot, ClaudeBot and PerplexityBot are not on that list.
  htmlLimitedBots: /.*/,
  serverExternalPackages: ['jsdom', '@ybd-project/ytdl-core', 'fabric'],
  // Keep onnxruntime-node's NATIVE BINARIES out of the serverless function.
  //
  // Nothing server-side ever runs ONNX: the models are loaded in the BROWSER by
  // onnxruntime-web (wasm from /ort/, weights from /models/), and
  // @huggingface/transformers is only ever reached through `await import()`
  // inside async, browser-only code paths (lib/stroMotionDraft/samRacket.ts,
  // racketDetect.ts). Webpack still TRACES the dependency it can see
  // statically, so the binaries get packed into the function even though they
  // are never executed there.
  //
  // That is harmless locally and fatal on Vercel. onnxruntime-node's install
  // metadata lists `'win32/x64': []` but `'linux/x64': ['cuda12']`, so a Linux
  // build additionally downloads libonnxruntime_providers_cuda.so /
  // _tensorrt.so — ~370MB of GPU inference libraries that do not exist on a
  // Windows install. Hence 44MB traced locally vs 412.91MB on Vercel, over the
  // 250MB function limit. Vercel has no GPU; these can never be used.
  // Keyed '**' (every route), not just '/analysis': nothing server-side in this
  // app ever runs ONNX, so these binaries are dead weight in any function they
  // get traced into.
  outputFileTracingExcludes: {
    '**': ['./node_modules/onnxruntime-node/bin/**'],
  },
  // The apex domain sends everything to `www`, the canonical host (lib/seo/site.ts). `permanent` is a 308,
  // which keeps the method and body. The query string is carried over.
  async redirects() {
    // The Academy moved from /blog to /academy. On the apex these go straight to the final URL (one hop), so
    // they must come before the catch-all apex rule.
    const moved = [
      ['/blog', '/academy'],
      ['/blog/category/:category', '/academy/category/:category'],
      ['/blog/:slug', '/academy/:slug'],
    ];
    const apex = [{ type: 'host', value: 'anglemotion.com' }];
    return [
      ...moved.map(([source, to]) => ({ source, has: apex, destination: `https://www.anglemotion.com${to}`, permanent: true })),
      ...moved.map(([source, destination]) => ({ source, destination, permanent: true })),
      {
        source: '/:path*',
        has: [{ type: 'host', value: 'anglemotion.com' }],
        destination: 'https://www.anglemotion.com/:path*',
        permanent: true,
      },
    ];
  },
  // Blog pages are regenerated on the server (ISR), so the Markdown files must ship with the functions.
  outputFileTracingIncludes: {
    '**': ['./content/blog/**/*'],
  },
  async headers() {
    return [
      {
        source: '/api/:path*',
        headers: [
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Embedder-Policy', value: 'unsafe-none' },
        ],
      },
      {
        // Model weights never change under the same name (new versions get a new file name): let the browser keep them.
        source: '/models/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
      {
        source: '/(.*)',
        headers: [
          { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
          { key: 'Cross-Origin-Embedder-Policy', value: 'credentialless' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
        ],
      },
    ];
  },
  webpack: (config) => {
    config.resolve.fallback = {
      ...config.resolve.fallback,
      canvas: false,
      fs: false,
    };
    return config;
  },
};

module.exports = withSentryConfig(withBundleAnalyzer(nextConfig), {
  // Source maps are uploaded only when SENTRY_AUTH_TOKEN (with SENTRY_ORG and
  // SENTRY_PROJECT) is set in the build environment; without them the plugin
  // does nothing. EU region: set SENTRY_URL=https://de.sentry.io for uploads.
  silent: true,
  telemetry: false,
  disableLogger: true,
  release: { name: process.env.VERCEL_GIT_COMMIT_SHA || undefined },
});
