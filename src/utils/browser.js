import fs from 'node:fs';
import path from 'node:path';

/** Finds Chrome (or Edge / Chromium) already installed on this computer, so nothing has to be downloaded. */
export function findBrowser(env = process.env, platform = process.platform) {
  const pf = env.PROGRAMFILES ?? 'C:\\Program Files';
  const pf86 = env['PROGRAMFILES(X86)'] ?? 'C:\\Program Files (x86)';
  const local = env.LOCALAPPDATA ?? '';
  const candidates =
    platform === 'win32'
      ? [
          path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          local && path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
          path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
          path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
        ]
      : platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge'];
  return candidates.filter(Boolean).find((p) => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  });
}

/** Plain words for the most common start-up problem. */
export function friendlyStartError(err) {
  const m = String(err?.message ?? err);
  if (/Could not find (Chrome|browser)|Failed to launch the browser|No usable sandbox/i.test(m) && /find|launch/i.test(m)) {
    return 'No Chrome browser was found on this computer. Install Google Chrome, or set PUPPETEER_EXECUTABLE_PATH in your .env file to your Chrome or Edge program, then restart.';
  }
  if (/browser is already running/i.test(m)) {
    return 'A hidden Chrome from an earlier run is still open. Close it (see the README, section Problems), then restart.';
  }
  return m;
}
