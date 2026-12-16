import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

import {
  anonymousConvexEnv,
  anonymousEnvFilePath as getAnonymousEnvFilePath,
  configuredLocalBackendPort,
  ensureWorktreeLocalBackendPorts,
  ensureAnonymousEnvFile,
  projectLocalConfigPath as getProjectLocalConfigPath,
  readLocalEnv,
  refuseIfDevSessionRunning,
  stopLocalBackendForWorkspace,
  stopStaleWorktreeProcesses,
  waitForLocalBackendToStart,
} from "./lib/local-convex.mjs"
import {
  mergeFrontendEnv,
  shouldRegisterLocalGatewayRoute,
} from "./lib/dev-share.mjs"
import {
  clearDevSessionState,
  readDevSessionState,
  writeDevSessionState,
} from "./lib/dev-session.mjs"

const workspaceRoot = process.cwd()
const binDir = path.join(workspaceRoot, "node_modules", ".bin")
const convexCmd = path.join(
  binDir,
  process.platform === "win32" ? "convex.cmd" : "convex"
)
const shellCmd = process.platform === "win32" ? "sh.exe" : "sh"
const pnpmCmd = process.platform === "win32" ? "pnpm.cmd" : "pnpm"
const logDir = path.join(os.tmpdir(), "kino-dev", path.basename(workspaceRoot))
const shareMode = process.env.KINO_SHARE === "1"
const anonymousEnvFilePath = getAnonymousEnvFilePath(workspaceRoot)
const projectLocalConfigPath = getProjectLocalConfigPath(workspaceRoot)

fs.mkdirSync(logDir, { recursive: true })

// Elapsed time on each startup phase, so a slow boot shows where it waits.
const bootStartedAt = Date.now()
function logPhase(message) {
  const seconds = ((Date.now() - bootStartedAt) / 1000).toFixed(1)
  console.log(`[dev] ${message} (${seconds}s)`)
}

// One dev session per worktree. A second `pnpm dev` used to reap the first
// one's processes as "stale"; now it refuses and leaves the live session alone.
if (refuseIfDevSessionRunning(workspaceRoot)) process.exit(1)

// Reap Convex/Vite/portless processes orphaned by a previous, non-gracefully
// stopped `pnpm dev` of this worktree. Otherwise orphaned `convex dev` CLIs
// (whose backend is gone) retry forever and spam the console, and they pile up
// one stack per run. Only orphans are touched — see stopStaleWorktreeProcesses.
// Runs before this session is recorded so it can still read the dead session's
// recorded process groups.
const reaped = stopStaleWorktreeProcesses(workspaceRoot)
if (reaped.length > 0) {
  console.log(
    `[dev] reaped ${reaped.length} orphaned dev process(es) from a previous run: ${reaped.join(
      ", "
    )}`
  )
}

const sessionState = {
  supervisorPid: process.pid,
  startedAt: new Date().toISOString(),
  mode: shareMode ? "anonymous+share" : "anonymous",
  children: [],
}
writeDevSessionState(workspaceRoot, sessionState)
// Two `pnpm dev`s racing past the check above: the last writer wins and the
// other backs off before starting anything.
if (readDevSessionState(workspaceRoot)?.supervisorPid !== process.pid) {
  console.error(
    "[dev] another `pnpm dev` started in this worktree at the same time; stop it with `pnpm dev:stop` first."
  )
  process.exit(1)
}
process.on("exit", () => clearDevSessionState(workspaceRoot, process.pid))

function recordChildGroup(name, child) {
  if (!child.pid) return
  // Children are spawned detached, so each child pid is its process group id.
  sessionState.children.push({ name, pgid: child.pid })
  writeDevSessionState(workspaceRoot, sessionState)
}

function startProcess(name, command, args, env = process.env) {
  const logPath = path.join(logDir, `${name}.log`)
  // Truncate synchronously so readiness checks can never observe a previous
  // run's ready marker before the new child's log stream opens.
  fs.writeFileSync(logPath, "")
  const log = fs.createWriteStream(logPath, { flags: "a" })
  const child = spawn(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
    env,
    cwd: workspaceRoot,
  })

  // Tee output directly instead of following the log with `tail -f`. A
  // force-killed supervisor can leave tail processes orphaned, and every later
  // run would add another follower for the same file and duplicate every line.
  child.stdout.pipe(process.stdout, { end: false })
  child.stdout.pipe(log, { end: false })
  child.stderr.pipe(process.stderr, { end: false })
  child.stderr.pipe(log, { end: false })
  child.on("close", () => log.end())

  child.on("error", (error) => {
    console.error(`[${name}] failed to start:`, error)
  })
  recordChildGroup(name, child)

  return { child }
}
function prepareAnonymousConvex() {
  ensureAnonymousEnvFile(workspaceRoot)

  if (!fs.existsSync(projectLocalConfigPath)) {
    console.warn(
      "[convex] anonymous local backend is not seeded yet. Run `pnpm run setup` to initialize this worktree before dev."
    )
    return
  }

  stopLocalBackendForWorkspace(workspaceRoot)
  const ports = ensureWorktreeLocalBackendPorts(workspaceRoot)
  if (ports) {
    console.log(
      `[convex] using worktree-local Convex ports ${ports.cloud}/${ports.site}`
    )
  }
}

function convexDevArgs() {
  const args = [
    "dev",
    "--env-file",
    path.relative(workspaceRoot, anonymousEnvFilePath),
  ]

  if (fs.existsSync(projectLocalConfigPath)) {
    try {
      const config = JSON.parse(fs.readFileSync(projectLocalConfigPath, "utf8"))
      if (typeof config.backendVersion === "string") {
        args.push("--local-backend-version", config.backendVersion)
      }
    } catch {
      // Fall back to Convex's default latest-version resolution.
    }
  }

  return args
}

function killProcessGroup(child, signal) {
  if (!child.pid) return

  try {
    process.kill(-child.pid, signal)
  } catch {
    try {
      child.kill(signal)
    } catch {
      // Process is already gone.
    }
  }
}

prepareAnonymousConvex()
logPhase("previous local backend stopped")

// Local Convex is reachable only from this machine, so GitHub login runs through
// a `local` route on the dev gateway. It is a network call that doesn't need
// Convex, so it runs while Convex starts; Vite waits for it because the route is
// recorded in `.env.local`. Share mode skips it: the gateway accepts `local`
// routes only for `https://*.localhost` apps, never a Quick Tunnel origin.
function registerLocalGatewayRoute() {
  if (!shouldRegisterLocalGatewayRoute(process.env)) {
    console.log(
      "[dev] share mode: skipping the local GitHub login route; GitHub login is unavailable over Quick Tunnels."
    )
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const child = spawn(
      "node",
      [path.join("scripts", "gateway-local-route.mjs")],
      { stdio: "inherit", cwd: workspaceRoot }
    )
    const timeout = setTimeout(() => child.kill("SIGTERM"), 20_000)
    const done = () => {
      clearTimeout(timeout)
      logPhase("GitHub login route done")
      resolve()
    }
    child.on("exit", done)
    child.on("error", done)
  })
}
const gatewayRoute = registerLocalGatewayRoute()

const convexEnv = anonymousConvexEnv()

const children = []

let shuttingDown = false

function shutdown(signal = "SIGTERM") {
  if (shuttingDown) return
  shuttingDown = true

  for (const { child } of children) {
    killProcessGroup(child, signal)
  }
}

function exitFromSignal(signal) {
  shutdown(signal)
  process.exit(128 + (signal === "SIGINT" ? 2 : 15))
}

process.on("SIGINT", () => exitFromSignal("SIGINT"))
process.on("SIGTERM", () => exitFromSignal("SIGTERM"))
process.on("exit", () => {
  if (!shuttingDown) {
    shutdown("SIGTERM")
  }
})

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Block Vite until Convex has pushed functions and is actually listening.
// Without this gate the browser connects to a not-yet-ready backend on first
// load and you have to refresh/restart `pnpm dev` a couple times before it
// sticks. Returns "ready" | "exited" | "timeout".
async function waitForConvexReady(logPath, child) {
  const pattern = /Convex functions ready!|Convex ready/i
  const port = configuredLocalBackendPort(workspaceRoot)
  const deadlineMs = 120000
  const started = Date.now()

  while (Date.now() - started < deadlineMs) {
    if (child.exitCode !== null || child.signalCode !== null) return "exited"
    if (fs.existsSync(logPath)) {
      try {
        if (pattern.test(fs.readFileSync(logPath, "utf8"))) {
          // Functions are pushed; for a local backend also confirm the port is
          // accepting connections before letting the frontend connect.
          if (port !== null) waitForLocalBackendToStart(port, 5000, workspaceRoot)
          return "ready"
        }
      } catch {
        // Log not readable yet; retry.
      }
    }
    await delay(300)
  }

  return "timeout"
}

// Start Convex first and wait for it, then Vite.
children.push({
  name: "convex",
  ...startProcess("convex", convexCmd, convexDevArgs(), convexEnv),
})

console.log("[dev] waiting for Convex backend before starting Vite…")
const convexLogPath = path.join(logDir, "convex.log")
const readiness = await waitForConvexReady(convexLogPath, children[0].child)

if (readiness === "exited") {
  console.error(`[convex] exited before becoming ready. See ${convexLogPath}`)
  shutdown("SIGTERM")
  process.exit(1)
} else if (readiness === "timeout") {
  console.warn(
    `[dev] Convex not ready after 120s; starting Vite anyway. See ${convexLogPath}`
  )
} else {
  logPhase("Convex backend ready")
}

await gatewayRoute
const localEnv = readLocalEnv(workspaceRoot)
const frontendEnv = mergeFrontendEnv(process.env, localEnv)

// Best-effort: register this dev deployment's webhook receiver with the gateway
// fan-out (no-op when gateway env vars are absent, or when the selected Convex
// site URL is local-only).
spawn(
  "node",
  [path.join("scripts", "gateway-webhook-target.mjs"), "register"],
  {
    stdio: "inherit",
    env: frontendEnv,
    cwd: workspaceRoot,
  }
)
logPhase("starting Vite")

children.push({
  name: "vite",
  ...startProcess(
    "vite",
    shareMode ? pnpmCmd : shellCmd,
    shareMode
      ? ["run", "dev:vite"]
      : [path.join("scripts", "dev-portless.sh"), "pnpm", "run", "dev:vite"],
    frontendEnv
  ),
})

for (const { name, child } of children) {
  child.on("exit", (code, signal) => {
    if (shuttingDown) return

    shuttingDown = true

    for (const other of children) {
      if (other.child.pid !== child.pid) {
        killProcessGroup(other.child, "SIGTERM")
      }
    }

    if (signal) {
      console.error(`[${name}] exited from ${signal}`)
      process.exit(128 + (signal === "SIGINT" ? 2 : 15))
    }

    process.exit(code ?? 0)
  })
}

// The first page load compiles the server bundle, which takes a while. Request
// the home page once Vite listens, so that happens before you open a tab: a
// reload during that compile loses responses, and each lost auth refresh
// counts toward Convex Auth's session revocation. The request has no cookies,
// so it never touches a session.
async function warmUp() {
  const vite = children.find((entry) => entry.name === "vite")
  const viteLogPath = path.join(logDir, "vite.log")
  const deadline = Date.now() + 120_000
  let localUrl = null
  while (!localUrl && Date.now() < deadline) {
    if (shuttingDown || vite.child.exitCode !== null) return
    try {
      localUrl = fs
        .readFileSync(viteLogPath, "utf8")
        .match(/Local:\s+(http:\/\/127\.0\.0\.1:\d+)/)?.[1]
    } catch {
      // Log not readable yet; retry.
    }
    if (!localUrl) await delay(300)
  }
  if (!localUrl) return
  logPhase("Vite listening; loading the app once to compile it")

  let publicUrl = null
  try {
    publicUrl = fs
      .readFileSync(viteLogPath, "utf8")
      .match(/->\s+(https:\/\/\S+\.localhost:\d+)/)?.[1]
  } catch {
    // Only used for the forwarded headers and the final message.
  }
  const headers = publicUrl
    ? {
        "x-forwarded-host": new URL(publicUrl).host,
        "x-forwarded-proto": "https",
      }
    : {}
  try {
    const response = await fetch(`${localUrl}/`, {
      headers,
      signal: AbortSignal.timeout(180_000),
    })
    await response.arrayBuffer()
    if (shuttingDown) return
    logPhase(
      `app ready${response.ok ? "" : ` (warm-up got ${response.status})`}: ${publicUrl ?? localUrl}`
    )
  } catch (error) {
    if (!shuttingDown)
      console.warn(`[dev] warm-up request failed: ${error.message}`)
  }
}
void warmUp()
