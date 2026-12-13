<div align="center">

<img src="assets/icon.png" width="96" height="96" alt="CopyCat media player Logo" />

# CopyCat Media Player

**v1.4.2 — Back to the Roots**

**A focused, lightweight desktop media player for Windows.**  
*Built on Electron, HTML5 Video/Canvas, FFmpeg/FFprobe, and the Web Audio API — bringing Juxtopposed's VLC redesign concept to life with a modular playback core, HLS/direct streaming, multi-track audio and subtitle handling, chapter & anime skip tools, and a local HTTP automation API.*

[![Release](https://img.shields.io/github/v/release/georgschneider96-collab/CopyCat-media-player?color=E07A16&label=Release&style=flat-square)](https://github.com/georgschneider96-collab/CopyCat-media-player/releases/latest)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%7C%2011%20(x64)-blue?style=flat-square)](https://github.com/georgschneider96-collab/CopyCat-media-player)
[![Electron](https://img.shields.io/badge/Electron-35.0-47848F?style=flat-square&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)](LICENSE)

</div>

---

## Overview

**CopyCat Media Player** is a standalone, frameless desktop media player for Windows inspired by Juxtopposed's *VLC After 25 Years* UI concept.

With **v1.4.0 ("Back to the Roots")**, CopyCat returns to a streamlined, modular playback core: heavy download queues, batch workflows, and offline media editing tools have been decoupled into the companion **FetchCat** project, while the renderer has been refactored into dedicated modules for audio DSP, subtitles, chapters, library browsing, queue management, video inspection, and keyboard shortcuts.

---

## Key Features

### Refined Frameless Interface
- **Custom Titlebar & Folder Breadcrumb**: Frameless dark acrylic layout with window snapping, smooth fullscreen transitions, and a clickable folder breadcrumb that opens the current media directory directly in Windows Explorer.
- **9 Built-In Accent Themes**: *Traffic Cone Orange, Amber, Lime, Emerald, Cyan, Blue, Purple, Magenta, Rose* plus custom hex color support driving CSS custom properties (`--accent`, `--accent-rgb`).
- **Slide-Over Drawers & Auto-Sized Popovers**: Left Library & Video Details sidebar and Right Queue & Bookmarks drawer with clean, scroll-free bottom playback popovers that auto-hide during video playback.

### Local Media & Direct Network Streaming
- **Hardware-Accelerated Chromium Playback**: Configures Chromium GPU decode flags (`enable-accelerated-video-decode`, `enable-accelerated-mjpeg-decode`) with an RFC 7233 byte-range `media:///` protocol handler for fast local seeking.
- **Broad Container Compatibility**: Plays native HTML5 media (`.mp4`, `.webm`, `.mp3`, `.flac`, `.wav`, `.ogg`, `.m4a`, `.opus`) as well as extended containers (`.mkv`, `.avi`, `.ts`, `.m2ts`, `.flv`, `.vob`, `.wmv`) via bundled FFmpeg/FFprobe live fragmented-MP4 streaming with H.264 stream copy when compatible.
- **Direct HTTP/HTTPS & HLS (`.m3u8`) Streaming**: Built-in `hls.js` playback, manifest inspection, quality/audio variant selection, isolated headless stream sniffer, and smart `+1 Ep` URL incrementing that preserves zero-padding.

### Web Audio DSP & Visualizer
- **200% Volume Boost with Peak Protection**: Web Audio `GainNode` amplification up to 200%, backed by a downstream two-stage safety chain (`DynamicsCompressorNode` at 20:1 ratio / `-0.5 dBFS` threshold followed by a 2x-oversampled `tanh` `WaveShaperNode` soft-clipper) to curb harsh digital clipping.
- **Multi-Band Equalizer & Night Mode (DRC)**: Built-in presets (*Flat Studio, Bass Boost, Cinema Wide, Vocal Clarity, Night Softener*) with live biquad filtering.
- **Real-Time Audio Visualizer**: Frequency spectrum canvas renderer using pre-allocated typed arrays and cached styles.

### Multi-Track Audio & Subtitle Engine
- **Accurate Track Classification**: Uses FFprobe stream metadata and dispositions to display clean, human-readable audio labels (`Japanese (Original) [JPN]`, `English (Dub) [ENG]`) and subtitle labels (`English`, `German`, `German (Inserts)`, `English (SDH)`).
- **Dedicated Inserts / Forced Subtitle Handling**: Accurately detects forced/inserts tracks (including MP4 `mov_text` tracks where both `forced=1` and `default=1` are set), isolates them from the full-dialogue subtitle dropdown, and lets you toggle them independently via **Show Insert / Forced Subtitles** matched to the active audio language.
- **Preferred Audio & Fallback Subtitle Automation**: Configure your preferred audio language and automatic fallback subtitles when a file lacks your preferred audio track, plus optional autoplay subtitles and external `.srt`/`.vtt` loading.
- **Fast Cue Lookup & Styling**: Binary-search cue synchronization with equality memoization, customizable font/size/color/background, and an interactive subtitle density timeline on the seekbar.

### Chapters & Anime Skip
- **Embedded Chapters & Timeline Segments**: Reads container chapter markers and displays clickable segment boundaries directly on the seekbar.
- **Configurable Online AniSkip Fallback**: Optional AniList/AniSkip integration (off by default; enable it in **Settings → Playback**) fetches verified OP/ED skip intervals when a file has no embedded chapters and builds in-memory contiguous chapters (`Prologue`, `Opening`, `Episode`, `Ending`, `Preview`) without modifying source files.
- **One-Key Skipping**: Press `Tab` (or click the floating Skip button aligned to the seekbar) to jump past openings, endings, or recaps, with optional Full Binge auto-skip mode.

### Power-User Controls & Windows Integration
- **Live Hover Scrubbing**: Floating thumbnail preview card with LRU frame caching.
- **Hold for 2.0x Speed**: Hold `Space` (or long-press the video canvas) to speed up to 2.0x and release to resume normal playback speed.
- **Playback Utilities**: Auto-pause when minimized, Stop After Current Episode (`E`), Sleep Timer, Boss Key (`F12`), Always-on-Top Picture-in-Picture (`P` via bundled C# helper), Video Snapshots (`S`), and watched-episode indicators.
- **Windows Shell Integration**: Registers 21 video and audio file associations, Windows Explorer context menu entries, Taskbar Thumbnail Toolbar controls, and System Media Transport Controls (SMTC).

### Local HTTP Control & Automation Bridge
- Hosts a loopback-only REST HTTP server on `127.0.0.1:4500` (`/`, `/api/status`, `/api/control`) for local scripts, CLI utilities, and desktop AI assistants.
- Enforces loopback `Host` validation, `Origin` verification, and `Sec-Fetch-Site: cross-site` blocking to protect against browser CSRF and DNS rebinding attacks. The internal media routes (`/api/stream`, `/api/thumb`) additionally require a per-session token known only to the player window.

### Removing the Windows Integration
Run `Unregister_CopyCat.cmd` (or `bin\unregister_associations.ps1`) to remove the file associations, context-menu entries, scheduled task, global `copycat` command and AI skill that **Set as default player** installs for the current user. It also removes per-user VLC overrides left by earlier CopyCat versions, so VLC opens its files again.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Space` / `K` | Toggle Play / Pause *(Hold Space >220ms for 2.0x Speed)* |
| `F` / Double-Click | Toggle Fullscreen |
| `M` | Toggle Audio Mute |
| `Z` / `A` | Cycle Aspect Ratio *(Contain, Cover, Stretch, 16:9, 4:3, 21:9)* |
| `B` | Cycle Audio Track |
| `C` | Toggle Subtitles On / Off |
| `PageDown` / `Ctrl + Right` | Jump to Next Chapter / Segment |
| `PageUp` / `Ctrl + Left` | Jump to Previous Chapter / Segment |
| `←` / `→` | Seek -5s / +5s *(Shift for ±15s)* |
| `↑` / `↓` | Volume +5% / -5% *(Up to 200% boost)* |
| `[` / `]` | Playback Speed -0.25x / +0.25x |
| `Tab` | Skip Active Intro / Outro / Segment |
| `E` | Toggle "Stop After Current Episode" |
| `P` | Toggle Always-on-Top Picture-in-Picture (PiP) |
| `Ctrl + B` | Add Timestamp Bookmark |
| `S` / `Shift + S` | Capture & Save Video Snapshot |
| `F12` | Boss Key: Mute, Pause & Minimize |
| `Ctrl + O` | Open Media File |
| `Ctrl + F` | Open Media Folder |
| `Ctrl + P` | Open Preferences & Themes |
| `Escape` | Close Popovers / Exit Fullscreen |

---

## Installation

### Option 1: Standalone Installer or Portable Executable (Recommended)
Download the latest release binaries from [GitHub Releases](https://github.com/georgschneider96-collab/CopyCat-media-player/releases/latest):
- **`CopyCat-media-player-Setup-1.4.2.exe`**: Windows installer with file associations and desktop/start-menu shortcuts.
- **`CopyCat-media-player-1.4.2-portable.exe`**: Zero-install standalone portable executable.
- **`SHA256SUMS.txt`**: Companion SHA-256 verification manifest used by CopyCat's built-in updater.

### Option 2: Run from Source

#### Prerequisites
- [Node.js](https://nodejs.org/) (v18 or higher)
- npm (bundled with Node.js)
- Windows 10 or 11 (64-bit)
- Optional for extended container transcoding/probing when running from source: place `ffmpeg.exe` and `ffprobe.exe` in `bin/` (or ensure they are available on your system `PATH`).

#### Setup & Commands
```powershell
# Clone the repository
git clone https://github.com/georgschneider96-collab/CopyCat-media-player.git
cd CopyCat-media-player

# Install dependencies
npm install

# Start CopyCat media player
npm start

# Run automated test suite
npm test
```

#### Packaging Windows Binaries
```powershell
# Build NSIS installer and portable executable into dist/
npm run dist

# Build portable executable only
npm run dist:portable
```

---

## Architecture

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

---

## License

This project is licensed under the [MIT License](LICENSE).

Bundled third-party software (FFmpeg under GPL v3, hls.js under Apache 2.0, Electron/Chromium) keeps its own license; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and the `licenses/` folder. The installer copies these files next to the program.

---

<div align="center">
  <sub>Inspired by Juxtopposed's VLC redesign concept. Focused on fast, modular Windows media playback.</sub>
</div>
