import { transform } from "esbuild";
import { defineConfig } from "vitest/config";

// Vite 8 transforms TypeScript with oxc, which lowers only legacy decorators:
// it leaves this library's TC39 Stage 3 decorators (`@Entity`, `@Table`,
// `@StringAttribute`, ...) in place, and Node cannot run them yet, so every
// file that declares an entity fails with `SyntaxError: Invalid or unexpected
// token`. esbuild lowers Stage 3 decorators for any target short of `esnext`,
// so it transforms the TypeScript here instead, at tsconfig.json's target.
export default defineConfig({
  oxc: false,
  plugins: [
    {
      name: "lower-stage-3-decorators",
      enforce: "pre",
      async transform(code: string, id: string) {
        if (!id.endsWith(".ts")) return null;
        const result = await transform(code, {
          loader: "ts",
          target: "es2025",
          sourcemap: true,
          sourcefile: id
        });
        return { code: result.code, map: result.map };
      }
    }
  ],
  test: {
    globals: true,
    environment: "node",
    // pool: "forks" so process.env.TZ propagates from the parent at fork time
    // (test.env is applied post-init in worker pools, after Node's Intl/Date
    // caches have already initialized — forks-mode inherits the parent's TZ
    // before any caching can happen).
    pool: "forks",
    env: {
      TZ: "UTC"
    },
    include: ["**/*.test.ts"],
    // Conservative pin: 95+ setSystemTime sites in Create.test.ts /
    // Update.test.ts / Delete.test.ts depend on timestamp-derived PK/SK
    // assertions. The suite uses none of queueMicrotask, process.nextTick,
    // setImmediate, clearTimeout/Interval, or hrtime under fake timers, so
    // we pin to the minimum surface that the suite actually exercises —
    // future timer-touching tests just need to add what they need here.
    fakeTimers: {
      toFake: ["setTimeout", "setInterval", "Date", "performance"]
    },
    coverage: {
      provider: "v8",
      reporter: ["text", "text-summary", "json"],
      include: ["src/**/*.ts"],
      exclude: [
        "**/node_modules/**",
        "dist/**",
        "tests/integration/mockModels.ts",
        "**/*.test.ts",
        "**/*.d.ts"
      ],
      thresholds: {
        branches: 85,
        functions: 60,
        lines: 85,
        statements: 85
      }
    }
  }
});
