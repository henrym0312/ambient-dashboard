/* eslint-disable @typescript-eslint/no-require-imports */
const { execSync, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

function hasActiveAudioOut() {
  try {
    const out = execFileSync('/usr/bin/pmset', ['-g', 'assertions'], {
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString();
    let inCoreAudio = false;
    for (const line of out.split('\n')) {
      if (/^\s+pid \d+\(/.test(line)) {
        inCoreAudio = line.includes('(coreaudiod):');
      } else if (inCoreAudio && line.includes('audio-out')) {
        return true;
      }
    }
    return false;
  } catch {
    return true; // safe fallback if pmset fails
  }
}

function getMacBattery() {
  try {
    const out = execSync('pmset -g batt').toString();
    const pctMatch = out.match(/(\d+)%/);
    const percent = pctMatch ? parseInt(pctMatch[1], 10) : null;
    const isAC = out.includes('AC Power');
    const isDischarging = /\bdischarging\b/.test(out);
    const isCharging = isAC && !isDischarging && /\bcharging\b/.test(out);
    return {
      percent,
      charging: isCharging,
      powerSource: isAC ? 'AC' : 'Battery',
      name: 'MacBook Air',
    };
  } catch {
    return null;
  }
}

function formatYouTubeTitle(raw, appName) {
  let clean = raw.replace(/\s*-\s*YouTube(?:\s*Music)?\s*$/i, '').trim();
  clean = clean.replace(/^\(\d+\)\s*/, '').trim();
  let artist = 'YouTube';
  let title = clean;
  const m = clean.match(/^(.+?)\s*[-–—:]\s*(.+)$/);
  if (m && m[1] && m[2] && m[1].length < 40) {
    artist = m[1].trim();
    title = m[2].trim();
  }
  return {
    title: title || 'YouTube Video',
    artist: artist || 'YouTube',
    album: appName || 'YouTube',
    isPlaying: true,
    source: 'youtube',
  };
}

function getChromiumMedia(appName, sourceName) {
  try {
    const isRunning = execSync(`pgrep -x "${appName}" || true`).toString().trim();
    if (!isRunning) return null;
    const script = `tell application "${appName}"
  repeat with w in windows
    repeat with t in tabs of w
      set tTitle to title of t
      set tUrl to URL of t
      if tUrl contains "youtube.com/watch" or tTitle contains "- YouTube" or tUrl contains "music.youtube.com" then
        return tTitle & "|||" & tUrl
      end if
    end repeat
  end repeat
end tell`;
    const res = execFileSync('osascript', ['-e', script], { timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (!res || res === 'missing value' || res.includes('error')) return null;
    const [rawTitle] = res.split('|||');
    return formatYouTubeTitle(rawTitle, sourceName);
  } catch {
    return null;
  }
}

function getSafariMedia() {
  try {
    const isRunning = execSync('pgrep -x Safari || true').toString().trim();
    if (!isRunning) return null;
    const script = `tell application "Safari"
  repeat with w in windows
    repeat with t in tabs of w
      set tTitle to name of t
      set tUrl to URL of t
      if tUrl contains "youtube.com/watch" or tTitle contains "- YouTube" or tUrl contains "music.youtube.com" then
        return tTitle & "|||" & tUrl
      end if
    end repeat
  end repeat
end tell`;
    const res = execFileSync('osascript', ['-e', script], { timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (!res || res === 'missing value' || res.includes('error')) return null;
    const [rawTitle] = res.split('|||');
    return formatYouTubeTitle(rawTitle, 'Safari');
  } catch {
    return null;
  }
}

function getSpotifyMedia() {
  try {
    const isRunning = execSync('pgrep -x Spotify || true').toString().trim();
    if (!isRunning) return null;
    const script = `tell application "Spotify"
if player state is playing then
  return name of current track & "|||" & artist of current track & "|||" & album of current track
else
  return "PAUSED"
end if
end tell`;
    const res = execFileSync('osascript', ['-e', script], { timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (!res || res === 'PAUSED' || res.includes('error')) return null;
    const [title, artist, album] = res.split('|||');
    return {
      title: title || 'Unknown Title',
      artist: artist || 'Unknown Artist',
      album: album || '',
      isPlaying: true,
      source: 'spotify',
    };
  } catch {
    return null;
  }
}

function getAppleMusic() {
  try {
    const isRunning = execSync('pgrep -x Music || true').toString().trim();
    if (!isRunning) return null;
    const script = `tell application "Music"
if player state is playing then
  return name of current track & "|||" & artist of current track & "|||" & album of current track
else
  return "PAUSED"
end if
end tell`;
    const res = execFileSync('osascript', ['-e', script], { timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (res === 'PAUSED' || !res || res.includes('error')) return null;
    const [title, artist, album] = res.split('|||');
    return {
      title: title || 'Unknown Title',
      artist: artist || 'Unknown Artist',
      album: album || '',
      isPlaying: true,
      source: 'applemusic',
    };
  } catch {
    return null;
  }
}

function getNowPlayingMedia(audioActive) {
  if (!audioActive) {
    return null;
  }
  return (
    getAppleMusic() ||
    getSpotifyMedia() ||
    getChromiumMedia('Microsoft Edge', 'Edge') ||
    getSafariMedia() ||
    null
  );
}

function getAccessoryPowerSources() {
  let bose = null;
  try {
    const out = execFileSync('/usr/bin/pmset', ['-g', 'accps'], {
      timeout: 3000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).toString();
    for (const line of out.split('\n')) {
      const low = line.toLowerCase();
      if (low.includes('bose') || low.includes('qc2')) {
        const pctMatch = line.match(/(\d{1,3})%/);
        if (pctMatch) {
          const isDischarging = /\bdischarging\b/.test(low);
          const isCharging = !isDischarging && /\bcharging\b/.test(low);
          const nameMatch = line.match(/^\s*-(.+?)\s*\(id=/);
          bose = {
            name: nameMatch ? nameMatch[1].trim() : 'Bose QC2',
            percent: parseInt(pctMatch[1], 10),
            charging: isCharging,
          };
        }
      }
    }
  } catch {
    // ignore
  }
  return { bose };
}

function getBluetoothDevices() {
  let keyboard = null;
  let mouse = null;
  let airpods = null;
  let bose = null;

  try {
    const raw = execSync('system_profiler SPBluetoothDataType -json', {
      maxBuffer: 10 * 1024 * 1024,
    }).toString();
    const data = JSON.parse(raw);
    const controllers = data.SPBluetoothDataType || [];
    for (const c of controllers) {
      const connected = c.device_connected || [];
      for (const item of connected) {
        const [devName, devInfo] = Object.entries(item)[0] || [];
        if (!devName || !devInfo) continue;
        const lowerName = devName.toLowerCase();

        // Keyboard
        if (
          lowerName.includes('keyboard') ||
          devInfo.device_minorType === 'Keyboard'
        ) {
          const bMatch = (devInfo.device_batteryLevelMain || '').match(/(\d+)%/);
          keyboard = {
            name: devName,
            percent: bMatch ? parseInt(bMatch[1], 10) : 100,
          };
        }

        // Mouse
        if (
          lowerName.includes('lift') ||
          lowerName.includes('mx vertical') ||
          lowerName.includes('mouse') ||
          devInfo.device_minorType === 'Mouse'
        ) {
          const bMatch = (devInfo.device_batteryLevelMain || '').match(/(\d+)%/);
          mouse = {
            name: devName,
            percent: bMatch ? parseInt(bMatch[1], 10) : null,
          };
        }

        // Bose Headphones (fallback if SPBluetoothDataType exposes battery)
        if (lowerName.includes('bose') || lowerName.includes('qc2')) {
          const bMatch = (devInfo.device_batteryLevelMain || '').match(/(\d+)%/);
          if (bMatch) {
            bose = {
              name: devName,
              percent: parseInt(bMatch[1], 10),
              charging: false,
            };
          }
          continue;
        }

        // AirPods
        if (
          lowerName.includes('airpods') ||
          (devInfo.device_minorType === 'Headphones' && !lowerName.includes('yealink'))
        ) {
          const lMatch = (devInfo.device_batteryLevelLeft || '').match(/(\d+)%/);
          const rMatch = (devInfo.device_batteryLevelRight || '').match(/(\d+)%/);
          const cMatch = (devInfo.device_batteryLevelCase || '').match(/(\d+)%/);
          airpods = {
            name: devName,
            left: lMatch ? parseInt(lMatch[1], 10) : null,
            right: rMatch ? parseInt(rMatch[1], 10) : null,
            case: cMatch ? parseInt(cMatch[1], 10) : null,
          };
        }
      }
    }
  } catch (err) {
    console.error('BT inspect error:', err);
  }

  const acc = getAccessoryPowerSources();
  if (acc.bose) {
    bose = acc.bose;
  }

  return { keyboard, mouse, airpods, bose };
}

const audioActive = hasActiveAudioOut();
const payload = {
  macbook: getMacBattery(),
  ...getBluetoothDevices(),
  media: getNowPlayingMedia(audioActive),
};

// Persist lightweight local probe cache so life-media can reuse without re-running AppleScript
try {
  const cacheDir = path.join(os.homedir(), '.cache', 'ambient-dashboard');
  fs.mkdirSync(cacheDir, { recursive: true });
  const cacheFile = path.join(cacheDir, 'last_probe.json');
  const tmpFile = `${cacheFile}.tmp`;
  fs.writeFileSync(
    tmpFile,
    JSON.stringify({ ts: Date.now() / 1000, audioActive, media: payload.media, bose: payload.bose }),
    'utf8'
  );
  fs.renameSync(tmpFile, cacheFile);
} catch {
  // best-effort cache
}

process.stdout.write(JSON.stringify(payload));
