# Changelog

All notable changes to CopyCat media player. Versions follow [Semantic Versioning](https://semver.org/).

## 1.4.2 (2026-12-13)

### Security
- Every IPC channel answers only the player page's top frame. FFprobe/FFmpeg inputs must be http(s) URLs or allowed local media files, and subtitle track numbers must be 0–999.
- The player window can no longer navigate away from its own page or attach a `<webview>`.
- Blocked folders are checked by their real location, so junctions, symlinks and short 8.3 names cannot reach them. Browser profiles and CopyCat's own data folder are blocked too.
- Updater: the checksum must name the exact installer file, the download is staged in a random temporary folder, and the installer is hashed again right before it starts.
- The media token is hidden in logs; only loopback origins may call the control API.

### Fixes & reliability
- Language detection no longer matches language names inside unrelated words.
- FFmpeg/FFprobe processes are always cleaned up, also when the app quits.
- AniSkip lookups are cached with a size limit; stream sniffer sessions are reused and their caches bounded.
- The seekbar hover preview resets correctly when you switch files.
- The log file rotates above 5 MB.

### Under the hood
- Code reorganized: main process in `src/main/`, player window in `src/renderer/`, and new modules for track languages, saved settings and the hover preview.
- `bin/build_launcher.cmd` also rebuilds `bin/pip-helper.exe`.
- Removed unused code and refreshed the documentation.
- 180 automated tests.

## 1.4.1 (2026-12-12)

### Security
- Per-session token for the internal stream and thumbnail routes; FFmpeg only reads media files outside sensitive folders.
- The updater only downloads the installer from its own GitHub check, pinned to this repository's release URLs.
- Stream sniffer: public pages cannot reach loopback/LAN hosts; the miruro/strm.cx sniffer and its header spoofing were removed.
- Stricter Content Security Policy.

### Fixes
- 18 control API actions the player handled but the server rejected (restoreSession, setAudioTrack, repeat, shuffle, abLoop, ...).
- Remote HEVC streams are transcoded instead of showing a black picture.
- File association registration no longer overwrites VLC's entries; `Unregister_CopyCat.cmd` undoes the Windows integration.
- Online AniSkip fallback is off by default.

### Cleanup
- Third-party notices and licenses ship with the installer; smaller install (only English and German Chromium locales).

## 1.4.0 — Back to the Roots

- Download queues, batch workflows and offline editing tools moved to the companion app **FetchCat**; CopyCat focuses on playback.
- Renderer split into modules for audio, subtitles, chapters, library, queue, details and hotkeys.
