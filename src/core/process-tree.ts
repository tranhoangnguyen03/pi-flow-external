import { spawn, type ChildProcess } from "node:child_process";

const FORCE_KILL_DELAY_MS = 2_000;

interface PendingForceKill {
  timer: ReturnType<typeof setTimeout>;
  killNow: () => void;
}

const pendingForceKills = new Set<PendingForceKill>();

function scheduleForceKill(delayMs: number, killNow: () => void): void {
  const entry: PendingForceKill = {
    killNow,
    timer: setTimeout(() => {
      pendingForceKills.delete(entry);
      killNow();
    }, delayMs),
  };
  entry.timer.unref();
  pendingForceKills.add(entry);
}

/**
 * Immediately escalates any pending SIGKILL timers from earlier abortChildTree
 * calls. Used during orderly host shutdown so descendants that ignored SIGTERM
 * cannot outlive the parent process when unref'd timers are discarded on exit.
 */
export function drainChildTrees(): void {
  for (const entry of [...pendingForceKills]) {
    clearTimeout(entry.timer);
    pendingForceKills.delete(entry);
    entry.killNow();
  }
}

export function abortChildTree(child: ChildProcess, options: {
  platform?: NodeJS.Platform;
  spawnProcess?: typeof spawn;
  forceKillDelayMs?: number;
} = {}): void {
  const platform = options.platform ?? process.platform;
  if (platform === "win32" && child.pid) {
    const killer = (options.spawnProcess ?? spawn)("taskkill", ["/pid", String(child.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true });
    killer.once?.("error", () => {});
    killer.unref();
    return;
  }
  if (platform !== "win32" && child.pid) {
    const processGroup = -child.pid;
    signalGroup(processGroup, "SIGTERM");
    scheduleForceKill(options.forceKillDelayMs ?? FORCE_KILL_DELAY_MS, () => signalGroup(processGroup, "SIGKILL"));
    return;
  }
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  scheduleForceKill(options.forceKillDelayMs ?? FORCE_KILL_DELAY_MS, () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  });
}

function signalGroup(processGroup: number, signal: NodeJS.Signals): void {
  try {
    process.kill(processGroup, signal);
  } catch {
    // The group may already be gone.
  }
}
