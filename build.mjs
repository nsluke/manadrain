import * as esbuild from "esbuild";
import { cpSync, mkdirSync } from "fs";

const watch = process.argv.includes("--watch");
const targetArg = process.argv.find((a) => a.startsWith("--target="));
const target = targetArg ? targetArg.split("=")[1] : "all";

const commonOptions = {
  bundle: true,
  format: "iife",
  sourcemap: false,
  minify: false,
};

const entryPoints = [
  { in: "src/service-worker.ts", out: "service-worker" },
  { in: "src/popup/popup.ts", out: "popup/popup" },
  { in: "src/print/print.ts", out: "print/print" },
  { in: "src/content-scripts/scryfall.ts", out: "content-scripts/scryfall" },
  { in: "src/content-scripts/edhrec.ts", out: "content-scripts/edhrec" },
  { in: "src/content-scripts/botbox.ts", out: "content-scripts/botbox" },
  { in: "src/content-scripts/botbox-bridge.ts", out: "content-scripts/botbox-bridge" },
  { in: "src/content-scripts/manapool.ts", out: "content-scripts/manapool" },
];

async function buildForBrowser(browser) {
  const outDir = browser === "firefox" ? "dist-firefox" : "dist-chrome";
  const esbuildTarget = browser === "firefox" ? "firefox111" : "chrome120";

  for (const entry of entryPoints) {
    const ctx = await esbuild.context({
      ...commonOptions,
      target: esbuildTarget,
      entryPoints: [entry.in],
      outfile: `${outDir}/${entry.out}.js`,
    });
    if (watch) {
      await ctx.watch();
      console.log(`[${browser}] Watching ${entry.in}...`);
    } else {
      await ctx.rebuild();
      ctx.dispose();
    }
  }

  // Copy static assets
  mkdirSync(`${outDir}/popup`, { recursive: true });
  mkdirSync(`${outDir}/print`, { recursive: true });
  mkdirSync(`${outDir}/icons`, { recursive: true });

  const manifestSrc = browser === "firefox" ? "manifest.firefox.json" : "manifest.json";
  cpSync(manifestSrc, `${outDir}/manifest.json`);
  cpSync("src/popup/popup.html", `${outDir}/popup/popup.html`);
  cpSync("src/popup/popup.css", `${outDir}/popup/popup.css`);
  cpSync("src/print/print.html", `${outDir}/print/print.html`);
  cpSync("src/print/print.css", `${outDir}/print/print.css`);
  cpSync("icons", `${outDir}/icons`, { recursive: true });

  if (!watch) {
    console.log(`[${browser}] Build complete → ${outDir}/`);
  }
}

async function build() {
  const browsers = target === "all" ? ["chrome", "firefox"] : [target];
  for (const browser of browsers) {
    await buildForBrowser(browser);
  }
}

build().catch((e) => {
  console.error(e);
  process.exit(1);
});
