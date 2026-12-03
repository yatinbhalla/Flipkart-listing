import { spawn } from 'child_process';

/**
 * Keep the machine awake while a run is going.
 *
 * The reason two overnight batches lost hours is not in this codebase: Windows put
 * the machine to sleep under them. A Playwright browser clicking through a form is
 * not activity as far as the idle timer is concerned — nobody is touching the mouse
 * — so at 8:39 one morning the run froze mid-navigation and came back at 11:33.
 *
 * So ask Windows to stay up, the same way a video player does: ES_CONTINUOUS |
 * ES_SYSTEM_REQUIRED, which keeps the system running while letting the screen go
 * dark. The flag belongs to the thread that set it, so a small PowerShell process
 * holds it and we kill that process when the run ends. Nothing is written to the
 * user's power settings — close the app and the machine sleeps as it always did.
 *
 * What this cannot do: stop a lid close, a low-battery hibernate, or a real power
 * cut on a machine with no battery. A run can still be frozen mid-listing, which is
 * what sleep.js is for.
 */
const script = () =>
  [
    "Add-Type -MemberDefinition '[DllImport(\"kernel32.dll\", SetLastError=true)] public static extern uint SetThreadExecutionState(uint esFlags);' -Name Power -Namespace Win32 | Out-Null",
    // 0x80000000 ES_CONTINUOUS | 0x00000001 ES_SYSTEM_REQUIRED. Deliberately not
    // ES_DISPLAY_REQUIRED: there is no reason to keep the screen lit all night.
    '[Win32.Power]::SetThreadExecutionState(0x80000001) | Out-Null',
    // Dies with its parent. A holder that outlived a hard-killed server would leave
    // the machine unable to sleep with nothing on screen to explain why, and a
    // second one would join it on the next start.
    `$owner = ${process.pid}`,
    'while (Get-Process -Id $owner -ErrorAction SilentlyContinue) { Start-Sleep -Seconds 15 }',
  ].join('; ');

let child = null;
let holders = 0;

/**
 * Hold the machine awake. Returns a release function; calling it twice is a no-op.
 * Nested holds are counted, so two storefronts in one run do not release early.
 */
export function keepAwake(log = () => {}) {
  let released = false;
  holders += 1;

  if (!child && process.platform === 'win32') {
    try {
      child = spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script()],
        { windowsHide: true, stdio: 'ignore', detached: false },
      );
      child.on('error', () => { child = null; });
      child.on('exit', () => { child = null; });
      log('Holding the machine awake until the run finishes.');
    } catch {
      child = null; // not worth failing a run over
    }
  }

  return function release() {
    if (released) return;
    released = true;
    holders = Math.max(0, holders - 1);
    if (holders === 0 && child) {
      try {
        child.kill();
      } catch {
        /* it is already gone */
      }
      child = null;
      log('Released the keep-awake hold — the machine can sleep again.');
    }
  };
}

/** For the server shutting down with a run still holding the lock. */
export function releaseAll() {
  holders = 0;
  try {
    child?.kill();
  } catch {
    /* already gone */
  }
  child = null;
}
