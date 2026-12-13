# Third-Party Notices

CopyCat media player is released under the MIT License (see `LICENSE`).
It ships with the following third-party software, which keeps its own license.

---

## FFmpeg / FFprobe (`bin/ffmpeg.exe`, `bin/ffprobe.exe`)

- **Version:** `2025-09-28-git-0fdb5829e3` (essentials build by gyan.dev, https://www.gyan.dev/ffmpeg/builds/)
- **License:** GNU General Public License, version 3 (this build is configured with `--enable-gpl --enable-version3`, including libx264 and libx265). Full text: `licenses/FFmpeg-GPL-3.0.txt`.
- **Copyright:** © the FFmpeg developers (https://ffmpeg.org).
- **Source code:** The corresponding source code is FFmpeg git commit `0fdb5829e3` (https://github.com/FFmpeg/FFmpeg/commit/0fdb5829e3), built with the configuration printed by `ffmpeg -buildconf`. The source of the external libraries in this build is linked from https://www.gyan.dev/ffmpeg/builds/.
- CopyCat runs FFmpeg as a separate program; it is not linked into CopyCat's own code.

## hls.js (`src/renderer/vendor/hls.min.js`)

- **Version:** 1.5.17 (https://github.com/video-dev/hls.js)
- **License:** Apache License 2.0. Copyright © 2017 Dailymotion; parts © 2013-2015 Brightcove. Notice: `licenses/hls.js-LICENSE.txt`, license text: `licenses/Apache-2.0.txt`.

## Electron and Chromium

- **Electron** 35.x — MIT License, © Electron contributors (https://www.electronjs.org).
- **Chromium** and its components — see `LICENSES.chromium.html` next to the program, which the installer includes automatically.

---

Third-party trademarks belong to their owners. CopyCat is not affiliated with VideoLAN or the VLC project.
