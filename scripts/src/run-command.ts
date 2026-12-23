/**
 * Runs a child process for a validation script with a time limit, so a stuck
 * tool (waiting on the network, on input, or deadlocked) cannot block
 * validation forever.
 *
 * The command is started through a tiny Node wrapper that puts it in its own
 * process group. On timeout the wrapper kills the whole group, so tools that
 * spawn helpers of their own (`pnpm`, `sh -c "a && b"`, tsc workers, ...) do
 * not keep running in the background after the check has given up. A second,
 * slightly longer limit on the wrapper itself is the backstop.
 */
import { spawnSync } from "node:child_process";

/** Thrown when a command did not finish within its time limit and was stopped. */
export class CommandStalledError extends Error {
  constructor(
    readonly label: string,
    readonly timeoutMs: number,
    readonly output: string,
  ) {
    super(
      `${label} stalled: it did not finish within ${formatSeconds(timeoutMs)} and was stopped.` +
        (output.trim() ? `\nOutput before it was stopped:\n${output.trim()}` : ""),
    );
  }
}

export interface CommandResult {
  /** True when the command exited with status 0. */
  ok: boolean;
  /** Exit status, or null when it was killed by a signal. */
  status: number | null;
  stdout: string;
  stderr: string;
  /** stdout followed by stderr. */
  output: string;
  /** Set when the command could not be started at all (e.g. not found). */
  error?: Error;
}

export interface RunCommandOptions {
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /** Time limit in ms; the command (and everything it started) is killed after it. */
  timeoutMs: number;
  /** Names the command in the "stalled" message, e.g. "orval" or "git ls-files". */
  label: string;
  /** Run `file` through /bin/sh (for package.json scripts). `args` must then be empty. */
  shell?: boolean;
}

const STALL_MARKER = "\n__run_command_stalled__\n";
const STALL_STATUS = 124;
/** Extra time the outer backstop gives the wrapper to clean up and exit. */
const BACKSTOP_MS = 10_000;

const WRAPPER = `
const { spawn } = require("node:child_process");
const [file, timeoutMs, shell, ...args] = process.argv.slice(1);
const child = spawn(file, args, { stdio: "inherit", detached: true, shell: shell === "1" });
const killGroup = () => { try { process.kill(-child.pid, "SIGKILL"); } catch {} };
const timer = setTimeout(() => {
  killGroup();
  process.stderr.write(${JSON.stringify(STALL_MARKER)}, () => process.exit(${STALL_STATUS}));
}, Number(timeoutMs));
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => { killGroup(); process.exit(1); });
child.on("error", (e) => { clearTimeout(timer); console.error(e.message); process.exit(127); });
child.on("exit", (code, signal) => {
  clearTimeout(timer);
  killGroup();
  process.exit(code ?? (signal ? 128 : 1));
});
`;

function formatSeconds(ms: number): string {
  return `${ms / 1000}s`;
}

/**
 * Runs `file args` and returns its result. Throws CommandStalledError when it
 * does not finish within `timeoutMs`; a non-zero exit is returned, not thrown.
 */
export function runCommand(file: string, args: string[], opts: RunCommandOptions): CommandResult {
  if (opts.shell && args.length) throw new Error("runCommand: pass the whole shell command as `file` when shell is set");
  const r = spawnSync(process.execPath, ["-e", WRAPPER, "--", file, String(opts.timeoutMs), opts.shell ? "1" : "0", ...args], {
    cwd: opts.cwd,
    env: opts.env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
    timeout: opts.timeoutMs + BACKSTOP_MS,
    killSignal: "SIGKILL",
  });
  const stdout = r.stdout ?? "";
  let stderr = r.stderr ?? "";
  const stalledInWrapper = r.status === STALL_STATUS && stderr.endsWith(STALL_MARKER);
  if (stalledInWrapper) stderr = stderr.slice(0, -STALL_MARKER.length);
  const output = [stdout, stderr].filter((s) => s.trim()).join("\n");
  const timedOut = (r.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  if (stalledInWrapper || timedOut) throw new CommandStalledError(opts.label, opts.timeoutMs, output);
  if (r.error) return { ok: false, status: null, stdout, stderr, output: r.error.message, error: r.error };
  if (r.status === 127 && !stdout && /ENOENT/.test(stderr)) {
    return { ok: false, status: 127, stdout, stderr, output, error: new Error(stderr.trim()) };
  }
  return { ok: r.status === 0, status: r.status, stdout, stderr, output };
}
