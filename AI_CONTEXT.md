# CopyCat media player — AI Assistant Context & Architecture Guide

> **Purpose of this file:** Give AI assistants and contributors a clear overview of how **CopyCat media player (v1.4.2 — "Back to the Roots")** is structured, how its renderer and main-process modules interact, and how to control a running player via its local HTTP API.

---

## 1. Project Overview
**CopyCat media player** is a standalone frameless Windows desktop media player built with **Electron + Vanilla HTML5/CSS3/JS + Web Audio API + FFmpeg/FFprobe**, inspired by Juxtopposed's *VLC After 25 Years* UI redesign.

No frontend bundler is required: main-process code lives in `src/main/`, the player window in `src/renderer/`. Edit a file and restart with `npm start`.

## 2. File Structure
```text
CopyCat media player/
├── LICENSE, THIRD_PARTY_NOTICES.md, licenses/   # MIT license & bundled third-party notices
├── README.md                       # Project overview, features, shortcuts & setup
├── CHANGELOG.md                    # What changed in each version
├── AI_CONTEXT.md                   # Technical architecture & local HTTP API guide
├── package.json                    # App manifest, scripts & electron-builder config
├── main.js                         # Main process entry: GPU flags, single-instance lock, media:/// protocol
├── preload.js                      # Secure contextBridge exposing window.copycat
├── CopyCat.exe                     # Desktop session launcher (built from bin/launcher.cs)
├── Launch_CopyCat.bat              # Start from source (installs dependencies on first run)
├── open_player.cmd                 # Open/control a running player (bin/open_player.ps1)
├── Unregister_CopyCat.cmd          # Remove the Windows integration again
├── build_release.cmd               # Run tests, then build installer & portable exe (log: dist/build-log.txt)
├── assets/                         # App icon & taskbar thumbnail toolbar icons
├── bin/
│   ├── ffmpeg.exe, ffprobe.exe     # Bundled media tools (not in the repository)
│   ├── pip-helper.cs / .exe        # Always-on-Top PiP helper (source & build)
│   ├── launcher.cs                 # Source of CopyCat.exe
│   ├── build_launcher.cmd          # Rebuilds CopyCat.exe and pip-helper.exe
│   ├── open_player.ps1             # PowerShell launcher & HTTP bridge controller
│   ├── register_associations.ps1   # File associations & Explorer context menu
│   └── unregister_associations.ps1 # Undo the registration
├── src/
│   ├── main/                       # Main process services (IoC container)
│   │   ├── container.js            # ServiceContainer & WindowManager
│   │   ├── ipc.js                  # IPC registry with sender & input validation
│   │   ├── media-resolver.js       # FFprobe, subtitle classification & extraction, media:/// handler
│   │   ├── stream-manager.js       # FFmpeg live streams & seekbar thumbnails
│   │   ├── stream-resolver.js      # HLS manifest parser & episode URL tools
│   │   ├── stream-sniffer.js       # Stream sniffer router
│   │   ├── sniffers/               # Isolated base sniffer + site & generic sniffers
│   │   ├── anime-skip-resolver.js  # AniList & AniSkip lookup, in-memory chapters
│   │   ├── server.js               # Local HTTP control server (127.0.0.1:4500)
│   │   ├── media-token.js          # Per-session token for internal media routes
│   │   ├── process-utils.js        # FFmpeg/FFprobe process tracking & cleanup
│   │   ├── session.js              # Window state, taskbar buttons, desktop shortcut
│   │   ├── updater.js              # Fail-closed updater with mandatory SHA-256
│   │   └── logger.js               # Scoped file & console logging
│   └── renderer/                   # The player window (no bundler; loaded by index.html)
│       ├── index.html              # Player layout, drawers, popovers & settings
│       ├── styles.css              # Theme tokens, 9 accent presets, dark/light themes
│       ├── app.js                  # Playback controller & module orchestration
│       ├── icons.js                # Inline SVG icons
│       ├── renderer-helpers.js     # Shared formatters, sorting & storage sanitizers
│       ├── audio-engine.js         # Web Audio gain, EQ, night mode, limiter & visualizer
│       ├── subtitle-engine.js      # SRT/VTT parser & cue lookup
│       ├── chapter-engine.js       # Chapter markers, segments & skip prompt
│       ├── track-language.js       # Track languages, labels & load-time track choices
│       ├── preferences.js          # Saved settings <-> player state
│       ├── hover-thumbnail.js      # Seekbar hover preview
│       ├── sidebar-library.js      # Folder library & pinned folders
│       ├── sidebar-details.js      # Media details inspector
│       ├── drawer-queue.js         # Queue, bookmarks & history drawer
│       ├── hotkey-engine.js        # Keyboard shortcuts
│       └── vendor/hls.min.js       # hls.js for direct HLS playback
└── tests/
    ├── test-suite.js               # Zero-dependency regression & security tests (npm test)
    └── run_tests.cmd               # Double-click runner (writes tests/last-test-output.txt)
```

## 3. Design System & Theme Variables (`src/renderer/styles.css`)
Accent colors are driven by two CSS custom properties on `:root`:
- `--accent`: Hex or CSS color (default Traffic Cone Orange `#E07A16`)
- `--accent-rgb`: Comma-separated RGB triplet (`224, 122, 22`) used for translucent tints such as the seekbar fill (`rgba(var(--accent-rgb), 0.28)`).

9 built-in presets in `src/renderer/app.js` (`ACCENT_PRESETS`):
`orange`, `amber`, `lime`, `emerald`, `cyan`, `blue`, `purple`, `magenta`, `rose`.

## 4. Local HTTP Control API (`http://127.0.0.1:4500`)
While CopyCat media player is running, it hosts a local JSON HTTP server on `127.0.0.1:4500` so CLI tools, PowerShell scripts, and desktop AI assistants can inspect and control playback in real time.

> **Security Model:** Port 4500 strictly binds to `127.0.0.1` (loopback only), validates loopback `Host` headers to prevent DNS rebinding, and rejects cross-site browser requests (`Origin` / `Sec-Fetch-Site: cross-site`) on control/status endpoints with `403 Forbidden`, while serving internal fragmented-MP4 media streams (`/api/stream`, `/api/thumb`) to Electron's renderer. Never expose port 4500 to external networks.

### Endpoints
- **`GET http://127.0.0.1:4500/`** — Self-documenting API schema & available commands.
- **`GET http://127.0.0.1:4500/api/status`** — Returns live player state:
  ```json
  {
    "app": "CopyCat media player",
    "version": "1.4.2",
    "playing": true,
    "title": "example.mp4",
    "filePath": "C:\\Videos\\example.mp4",
    "currentTime": 136.4,
    "duration": 468.0,
    "volume": 100,
    "muted": false,
    "speed": 1,
    "accent": "orange",
    "queueLength": 4,
    "streamEngine": "native"
  }
  ```
- **`GET http://127.0.0.1:4500/api/stream?path=...&start=0&vcodec=h264&token=...`** — *Internal (renderer only).* On-the-fly FFmpeg fragmented-MP4 stream for containers/codecs not natively decoded by Chromium.
- **`GET http://127.0.0.1:4500/api/thumb?path=...&t=120&token=...`** — *Internal (renderer only).* On-demand hover preview frame generator for streamed media.
  Both media routes require the per-session `token` that the main process hands to the renderer over IPC (`src/main/media-token.js`) and only accept media files outside sensitive folders; requests without it get `403`.
- **`POST http://127.0.0.1:4500/api/control`** — Execute an action:
  ```json
  { "action": "togglePlay" }
  ```
  Supported `action` values:
  - `"play"`, `"pause"`, `"togglePlay"`, `"stop"`, `"next"`, `"prev"`
  - `"seek"` with `"value": 120` (seconds) or `"delta": 10` (relative seconds)
  - `"volume"` with `"value": 125` (`0` to `200`)
  - `"mute"`, `"toggleFullscreen"`, `"togglePip"`, `"bringToFront"`, `"close"`, `"restoreSession"`
  - `"speed"` with `"value": 1.25` (`0.25` to `2.0`)
  - `"setAudioTrack"` / `"setSubtitleTrack"` with `"index"` or a language/name `"value"`
  - `"repeat"` (`"value"`: `off`, `all`, `one`), `"shuffle"`, `"abLoop"` (`"value"`: `a`, `b`, `clear`), `"step"` (`"delta"`)
  - `"setTheme"` (`light` / `dark`), `"toggleTheme"`, `"nightMode"`, `"ghostMode"`, `"setAspect"`, `"cycleAspect"`
  - `"snapshot"`, `"snapshotClipboard"`, `"setSleepTimer"` (`"minutes"`), `"bossKey"`, `"toggleStopAfterCurrent"`
  - `"setAccent"` with `"value": "cyan"` (preset name or `#RRGGBB` hex color)
  - `"openFile"` with `"filePath": "C:\\Videos\\example.mp4"`
  - `"openFolder"` with `"folderPath": "C:\\Videos"`

### PowerShell Examples
```powershell
# Check playback status
Invoke-RestMethod http://127.0.0.1:4500/api/status

# Switch accent theme to purple
Invoke-RestMethod -Method Post http://127.0.0.1:4500/api/control -ContentType "application/json" -Body '{"action":"setAccent","value":"purple"}'

# Open a local video file
Invoke-RestMethod -Method Post http://127.0.0.1:4500/api/control -ContentType "application/json" -Body '{"action":"openFile","filePath":"C:\\Videos\\example.mp4"}'
```

---

## 5. Chapters, Anime Skip & Subtitle Classification
- **Embedded Chapters First, Optional AniSkip Fallback**: If a media file contains embedded chapters, CopyCat uses them directly. When no embedded chapters exist and **Online AniSkip Fallback** is enabled in Settings → Playback (off by default, because it sends the parsed title to AniList), `src/main/anime-skip-resolver.js` queries AniList and AniSkip for verified OP/ED intervals and generates contiguous in-memory chapters (`Prologue`, `Opening`, `Episode`, `Ending`, `Preview`) without modifying source files.
- **MP4 `mov_text` Inserts/Forced Subtitle Detection (`src/main/media-resolver.js` & `src/renderer/app.js`)**: FFprobe queries stream dispositions alongside tags so forced tracks (which in FFmpeg-muxed MP4s carry both `disposition.forced=1` and `disposition.default=1`) are accurately classified as `isForced: true`. Inserts/Forced tracks are controlled strictly by the **Show Insert / Forced Subtitles** toggle matched to the active audio language, while regular dialogue tracks appear cleanly in the **Embedded Subtitle** dropdown without `(Original)` suffixes.
- **Preferred Audio & Fallback Subtitles**: `applyLanguagePreferencesOnLoad()` selects the user's preferred audio language when available and automatically activates fallback subtitles when the file lacks the preferred audio language.

## 6. Security & Audio DSP Hardening
- **HTTP Origin & DNS Rebinding Guard (`src/main/server.js`)**: Enforces loopback `Host` checks (`127.0.0.1`, `localhost`, `::1`), blocks `Sec-Fetch-Site: cross-site`, and rejects external web origins with `403 Forbidden`.
- **Validated Media Protocol & Folder IPC (`src/main/media-resolver.js`, `src/main/ipc.js`)**: `media:///` rejects traversal, null bytes, alternate data streams, non-media extensions, and sensitive OS/credential directories; `shell:openFolder` strictly validates that the target exists and is a directory before calling `shell.openPath`.
- **Headless Stream Sniffer Isolation (`src/main/sniffers/base-sniffer.js`)**: Ephemeral session partitions with all device permissions denied, popups blocked, protocols restricted to `http:`/`https:`, and loopback / RFC 1918 / link-local IP navigation blocked across frames.
- **Two-Stage Audio Peak Limiter (`src/renderer/audio-engine.js`)**: Combines a fast-attack `DynamicsCompressorNode` (`-0.5 dBFS`, `20:1`, `2ms` attack) with a 2x-oversampled `tanh` `WaveShaperNode` soft-clipper downstream of the 200% `GainNode`.
- **Fail-Closed Auto-Updater (`src/main/updater.js`)**: Enforces HTTPS and release-URL pinning, stages the download in a random temporary folder, requires a 64-character SHA-256 checksum bound to the exact asset filename (`<hash> *<file>` in the release notes or `SHA256SUMS.txt`), checks the Windows PE `MZ` header, and hashes the installer again right before launching it.
- **Locked-Down Window & IPC (`main.js`, `src/main/ipc.js`)**: The window can only show `src/renderer/index.html` (other navigations and `<webview>` are blocked), every IPC channel answers only that page's top frame, and FFprobe/FFmpeg inputs must be local media files or http(s) URLs.

## 7. Decoupled Architecture ("Back to the Roots")
- Heavy downloading, season batch processing, and offline media editing tools have been moved out into the standalone **FetchCat** companion application.
- CopyCat media player stays focused on fast local and direct network playback, clean multi-track audio/subtitle handling, chapter navigation, Web Audio DSP, and local HTTP automation.
