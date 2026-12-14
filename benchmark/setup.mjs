// Creates the benchmark repo: main = fixture/base, branch feature = base + fixture/feature.
// Usage: node benchmark/setup.mjs <empty-dir> [--no-install]
import { cpSync, existsSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const [target, flag] = process.argv.slice(2);
if (!target) throw new Error("Usage: node benchmark/setup.mjs <empty-dir> [--no-install]");
const dir = resolve(target);
if (existsSync(dir) && readdirSync(dir).length > 0) throw new Error(`${dir} is not empty`);

// Throwaway identity, local to this repo only.
const git = (...args) =>
  execFileSync("git", ["-c", "user.name=bench", "-c", "user.email=bench@example.invalid", ...args], { cwd: dir, stdio: "pipe" });

cpSync(join(here, "fixture/base"), dir, { recursive: true });
execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir });
git("add", "-A");
git("commit", "-q", "-m", "tiny-shop 1.0");
git("checkout", "-q", "-b", "feature/profile");
cpSync(join(here, "fixture/feature"), dir, { recursive: true });
git("add", "-A");
git("commit", "-q", "-m", "Add profile page with badge, money and orders by status");

if (flag !== "--no-install") {
  const root = join(here, "..");
  if (process.platform === "win32") {
    execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", join(root, "install.ps1"), "-Target", dir, "-Profiles", "typescript"], { stdio: "inherit" });
  } else {
    execFileSync("sh", [join(root, "install.sh"), dir, "typescript"], { stdio: "inherit" });
  }
}
console.log(`Benchmark repo ready: ${dir} (branch feature/profile, base main)`);
