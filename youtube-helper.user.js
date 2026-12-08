// ==UserScript==
// @name         YouTube helper
// @namespace    https://github.com/secardia/youtube-helper
// @version      0.5.2
// @description  Hides Shorts everywhere.
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        none
// @updateURL    https://raw.githubusercontent.com/secardia/youtube-helper/main/youtube-helper.user.js
// @downloadURL  https://raw.githubusercontent.com/secardia/youtube-helper/main/youtube-helper.user.js
// ==/UserScript==

const SHORTS_CSS = `
ytd-rich-shelf-renderer[is-shorts],
ytd-reel-shelf-renderer,
grid-shelf-view-model:has(a[href^="/shorts/"]),
ytd-rich-item-renderer:has(a[href^="/shorts/"]),
ytd-video-renderer:has(a[href^="/shorts/"]),
ytd-grid-video-renderer:has(a[href^="/shorts/"]),
ytd-compact-video-renderer:has(a[href^="/shorts/"]),
yt-lockup-view-model:has(a[href^="/shorts/"]),
ytd-guide-entry-renderer:has(a[title="Shorts"]),
ytd-guide-entry-renderer:has(a[aria-label="Shorts"]),
ytd-guide-entry-renderer:has(a[href="/shorts"]),
ytd-guide-entry-renderer:has(a[href^="/shorts/"]),
ytd-mini-guide-entry-renderer[aria-label="Shorts"],
ytd-mini-guide-entry-renderer[title="Shorts"],
ytd-mini-guide-entry-renderer:has(a[title="Shorts"]),
ytd-mini-guide-entry-renderer:has(a[href="/shorts"]),
ytd-mini-guide-entry-renderer:has(a[href^="/shorts/"]) {
  display: none !important;
}
`;

function installShortsStylesheet() {
  const style = document.createElement("style");
  style.textContent = SHORTS_CSS;
  document.documentElement.appendChild(style);
}

installShortsStylesheet();
