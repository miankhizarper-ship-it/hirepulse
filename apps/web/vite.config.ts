import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { visualizer } from "rollup-plugin-visualizer";

export default defineConfig(({ mode }) => {
  // DEV-ONLY mock auth: VITE_MOCK_CLERK=1 (in .env.local) swaps the real
  // Clerk SDK for src/dev/clerkMock.tsx so UI flows can be verified without
  // real Clerk credentials. The flag is never set in production builds.
  const loaded = loadEnv(mode, process.cwd(), "VITE_");
  // mode "lh" is a MEASUREMENT-ONLY build for Lighthouse in offline sandboxes
  // (real Clerk cannot resolve there). It is never deployed; check:prod-safety
  // still guards the production dist because it scans the official build only.
  const lhMock = mode === "lh";
  const mockClerk =
    lhMock || (mode === "development" && (loaded.VITE_MOCK_CLERK ?? process.env.VITE_MOCK_CLERK) === "1");
  // Bundle analysis (Phase 6B STEP 4): run `ANALYZE=1 npm run build` to emit
  // stats.html (treemap of every chunk). Off by default.
  const analyze = (loaded.ANALYZE ?? process.env.ANALYZE) === "1";
  return {
    plugins: [
      react(),
      tailwindcss(),
      ...(analyze
        ? [
            visualizer({
              filename: "stats.html",
              template: "treemap",
              gzipSize: true,
              brotliSize: true,
            }),
          ]
        : []),
    ],
    server: {
      port: 5173,
    },
    ...(mockClerk
      ? {
          resolve: {
            alias: [{ find: /^@clerk\/clerk-react$/, replacement: "/src/dev/clerkMock.tsx" }],
          },
        }
      : {}),
  };
});
