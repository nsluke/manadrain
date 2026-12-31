import * as esbuild from "esbuild";
import { cpSync, mkdirSync, watch as watch_fs } from "fs";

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

const staticAssets = [
  ["src/popup/popup.html", "popup/popup.html"],
  ["src/popup/popup.css", "popup/popup.css"],
  ["src/print/print.html", "print/print.html"],
  ["src/print/print.css", "print/print.css"],
  ["src/content-scripts/page.css", "content-scripts/page.css"],
];

function copyStaticAssets(browser, outDir) {
  mkdirSync(`${outDir}/popup`, { recursive: true });
  mkdirSync(`${outDir}/print`, { recursive: true });
  mkdirSync(`${outDir}/content-scripts`, { recursive: true });
  mkdirSync(`${outDir}/icons`, { recursive: true });

  const manifestSrc = browser === "firefox" ? "manifest.firefox.json" : "manifest.json";
  cpSync(manifestSrc, `${outDir}/manifest.json`);
  for (const [from, to] of staticAssets) {
    cpSync(from, `${outDir}/${to}`);
  }
  cpSync("icons", `${outDir}/icons`, { recursive: true });
}

async function buildForBrowser(browser) {
  const outDir = browser === "firefox" ? "dist-firefox" : "dist-chrome";
  const esbuildTarget = browser === "firefox" ? "firefox128" : "chrome120";

  const ctx = await esbuild.context({
    ...commonOptions,
    target: esbuildTarget,
    entryPoints: entryPoints.map((e) => ({ in: e.in, out: e.out })),
    outdir: outDir,
  });

  if (watch) {
    await ctx.watch();
    console.log(`[${browser}] Watching src/ ...`);
  } else {
    await ctx.rebuild();
    await ctx.dispose();
  }

  copyStaticAssets(browser, outDir);

  if (watch) {
    // esbuild only watches the files reachable from the entry points, so
    // manifest/HTML/CSS edits would otherwise never reach the output directory.
    watchFile(["manifest.json", "manifest.firefox.json", ...staticAssets.map(([from]) => from)], () => {
      copyStaticAssets(browser, outDir);
      console.log(`[${browser}] Static assets re-copied`);
    });
  } else {
    console.log(`[${browser}] Build complete → ${outDir}/`);
  }
}

function watchFile(paths, onChange) {
  let pending = null;
  for (const path of paths) {
    watch_fs(path, { persistent: true }, () => {
      if (pending) clearTimeout(pending);
      pending = setTimeout(onChange, 50);
    });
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
