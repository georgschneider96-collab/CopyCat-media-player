// src/main/process-utils.js
// Shared helpers for FFmpeg / FFprobe child processes: tree termination, stderr draining
// and a registry so every worker is killed when the app quits.

const { spawn } = require('child_process');

const terminatedPids = new Set();
const trackedProcesses = new Set();

function hasProcessExited(proc) {
  return (proc.exitCode !== null && proc.exitCode !== undefined)
    || (proc.signalCode !== null && proc.signalCode !== undefined);
}

/**
 * Kill a process, and on Windows fall back to `taskkill /T /F` if it has not exited shortly after.
 * Note: `proc.killed` only means a signal was sent, not that the process is gone, so it is never
 * used to decide whether the fallback is needed. Node keeps the process handle open until the
 * 'exit' event, so the PID cannot be reused by another process before the fallback runs.
 * @param {import('child_process').ChildProcess} proc
 * @param {{ spawnFn?: Function, delayMs?: number }} [options]
 */
function terminateProcessTree(proc, { spawnFn = spawn, delayMs = 120 } = {}) {
  if (!proc) return;
  try {
    if (proc._terminated) return;
    proc._terminated = true;

    const pid = proc.pid;
    if (pid && terminatedPids.has(pid)) return;
    if (pid) {
      terminatedPids.add(pid);
      if (terminatedPids.size > 200) {
        terminatedPids.delete(terminatedPids.values().next().value);
      }
    }

    if (hasProcessExited(proc)) return;

    let hasExited = false;
    if (typeof proc.once === 'function') {
      const onExit = () => { hasExited = true; };
      proc.once('exit', onExit);
      proc.once('close', onExit);
    }

    try { if (typeof proc.kill === 'function') proc.kill('SIGKILL'); } catch {}

    if (process.platform === 'win32' && typeof pid === 'number') {
      const taskTimer = setTimeout(() => {
        if (hasExited || hasProcessExited(proc)) return;
        try {
          process.kill(pid, 0); // throws if the process is already gone
          const killer = spawnFn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
          if (killer && typeof killer.on === 'function') killer.on('error', () => {});
          if (killer && typeof killer.unref === 'function') killer.unref();
        } catch {
          // Already exited: nothing to do
        }
      }, delayMs);
      if (typeof taskTimer.unref === 'function') taskTimer.unref();
    }
  } catch {
    // Best-effort cleanup
  }
}

/**
 * Read a child's stderr continuously so the pipe can never fill up and block the process,
 * keeping only the last maxBytes for error logging.
 * @returns {() => string} getter for the kept stderr tail
 */
function drainStderr(proc, maxBytes = 4096) {
  let tail = '';
  if (proc && proc.stderr && typeof proc.stderr.on === 'function') {
    if (typeof proc.stderr.setEncoding === 'function') proc.stderr.setEncoding('utf8');
    proc.stderr.on('data', (chunk) => {
      tail += chunk;
      if (tail.length > maxBytes) tail = tail.slice(-maxBytes);
    });
    proc.stderr.on('error', () => {});
  }
  return () => tail.trim();
}

/** Remember a worker until it closes, so killAllTrackedProcesses can stop it on quit. */
function trackProcess(proc) {
  if (!proc) return proc;
  trackedProcesses.add(proc);
  if (typeof proc.once === 'function') {
    proc.once('close', () => trackedProcesses.delete(proc));
    proc.once('error', () => trackedProcesses.delete(proc));
  }
  return proc;
}

function killAllTrackedProcesses() {
  for (const proc of [...trackedProcesses]) {
    trackedProcesses.delete(proc);
    terminateProcessTree(proc);
  }
}

function getTrackedProcessCount() {
  return trackedProcesses.size;
}

module.exports = {
  terminateProcessTree,
  drainStderr,
  trackProcess,
  killAllTrackedProcesses,
  getTrackedProcessCount,
  hasProcessExited
};
