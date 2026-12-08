# YouTube helper

A userscript for youtube.com: fewer distractions, a better speed control, and a few chores done for you.

## Features

- **Shorts hidden everywhere**: shelves, feed items, search results and the Shorts entry of the side menu.
- **Speed control** in the player's right controls: « ‹‹ 1.25x ›› ». The arrows step through the speed list (x0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 5, x16); hovering the label opens the whole list. The speed is remembered per channel, and YouTube's own speed entry is removed from the settings menu.
- **Auto like** after 30 s of actual playback (pauses and seeks do not count). Never on Shorts, never on a video you already liked or disliked, once per video. A toast tells you the outcome.
- **Watch Later cleanup**: a video leaves Watch Later once you have watched 90% of it, and every row of the Watch Later page gets a trash button. Removals are queued and retried when YouTube answers with a conflict.
- **yt-dlp command button** under the video (terminal icon): copies a ready-to-paste command to the clipboard. The command downloads to `~/Downloads` an MP4 up to 1080p (H.264 preferred) named `title [id].mp4`, with metadata and chapters, never gives up (infinite retries with backoff, resumes partial downloads), and downloads the single video, not its playlist. When the video was shot in English, the English subtitles (the channel's, else the auto transcript) are embedded as the default track and no subtitle file is left behind.

## Install

1. Install a userscript manager. [ScriptCat](https://github.com/scriptscat/scriptcat) is recommended; [Tampermonkey](https://www.tampermonkey.net/) works too.
2. In Brave or Chrome, turn on "Allow user scripts" for the manager (its details page in `chrome://extensions`).
3. Open the script's raw URL; the manager offers to install it, and updates it from there afterwards:

   https://raw.githubusercontent.com/secardia/youtube-helper/main/youtube-helper.user.js

### yt-dlp prerequisites

The copied command needs yt-dlp, ffmpeg and a JavaScript runtime:

```
brew install yt-dlp ffmpeg deno
```

## Privacy

The script runs only on youtube.com and talks only to YouTube, with the page's own session: the like is a click on the like button, and Watch Later removals are `edit_playlist` requests to YouTube. Per-channel speeds are stored locally by your userscript manager (`GM_setValue`). Nothing is sent anywhere else.

## Development

```
node --test
```

The pure logic (speed list, played counter, removal queue, command builder, ...) sits at the top of `youtube-helper.user.js` and is exported for Node when the file is loaded as a module; the rest is the page layer. To work on it locally, install a stub in your userscript manager that pulls the file from disk:

```
// ==UserScript==
// @name         YouTube helper (dev)
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @require      file:///path/to/youtube-helper/youtube-helper.user.js
// ==/UserScript==
```

(Allow access to file URLs for the manager if it asks.) YouTube changes its page without notice: when a selector breaks, the script shows an error toast.

## Licence

[MIT](LICENSE)
