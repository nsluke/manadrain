import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Only the real source tree. `application/` holds a stale vendored copy of
    // an older release; without this, `npm test` also ran that copy's tests and
    // reported passes for code that does not ship.
    include: ["src/**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**", "dist-chrome/**", "dist-firefox/**", "application/**"],
  },
});
