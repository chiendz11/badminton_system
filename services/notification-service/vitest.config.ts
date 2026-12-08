import swc from "unplugin-swc";
import { defineConfig } from "vitest/config";

// SWC keeps emitDecoratorMetadata so Nest DI and ValidationPipe behave as in the tsc build.
export default defineConfig({
  plugins: [swc.vite({ module: { type: "es6" } })],
  test: {
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 240_000,
    pool: "forks",
    fileParallelism: false,
  },
});
