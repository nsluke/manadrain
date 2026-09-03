import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** E2E runs against the built extension, so always build before testing. */
export default function setup() {
  execFileSync("npm", ["run", "build"], { cwd: ROOT, stdio: "inherit" });
}
