import { existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(scriptDir, "..");
const args = process.argv.slice(2);
const isWindows = process.platform === "win32";
const isBuildCommand = args[0] === "build";

function run(command, commandArgs, options = {}) {
  const result = spawnSync(command, commandArgs, {
    stdio: "inherit",
    cwd: repoRoot,
    ...options,
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function runTauriCli() {
  if (isWindows) {
    const tauriCmd = join(repoRoot, "node_modules", ".bin", "tauri.CMD");
    run("cmd.exe", ["/d", "/s", "/c", tauriCmd, ...args]);
    return;
  }

  const tauriBin = join(repoRoot, "node_modules", ".bin", "tauri");
  run(tauriBin, args);
}

if (isWindows && isBuildCommand) {
  const corepackPnpm = join(
    process.env.NVM_SYMLINK || dirname(process.execPath),
    "node_modules",
    "corepack",
    "dist",
    "pnpm.js",
  );

  if (existsSync(corepackPnpm)) {
    run(process.execPath, [corepackPnpm, "build"]);
  } else {
    run("cmd.exe", ["/d", "/s", "/c", "pnpm.cmd", "build"]);
  }
}

runTauriCli();
