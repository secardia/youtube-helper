// ==UserScript==
// @name         YouTube helper
// @namespace    https://github.com/secardia/youtube-helper
// @version      0.5.2
// @description  Hides Shorts everywhere; speed control remembered per channel; auto like after 30 s.
// @match        https://www.youtube.com/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        unsafeWindow
// @updateURL    https://raw.githubusercontent.com/secardia/youtube-helper/main/youtube-helper.user.js
// @downloadURL  https://raw.githubusercontent.com/secardia/youtube-helper/main/youtube-helper.user.js
// ==/UserScript==

// Pure core: no DOM, no window.

function normalizePath(path) {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

function isVideoPage(path) {
  return normalizePath(path) === "/watch";
}

function isWatchLaterPage(path, search) {
  return normalizePath(path) === "/playlist" && new URLSearchParams(search).get("list") === "WL";
}

const SPEEDS = [0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 5, 16];
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;

function speedKey(channelId) {
  if (!CHANNEL_ID.test(channelId)) {
    throw new Error(`invalid channel id: ${channelId}`);
  }
  return `speed:${channelId}`;
}

function speedForChannel(store, channelId) {
  const remembered = store.get(speedKey(channelId));
  return remembered === undefined ? 1 : remembered;
}

function rememberSpeed(store, channelId, speed) {
  if (!SPEEDS.includes(speed)) {
    throw new Error(`invalid speed: ${speed}`);
  }
  store.set(speedKey(channelId), speed);
}

function stepSpeed(rate, direction) {
  const next =
    direction > 0 ? SPEEDS.find((s) => s > rate) : SPEEDS.findLast((s) => s < rate);
  if (next !== undefined) return next;
  return direction > 0 ? SPEEDS[SPEEDS.length - 1] : SPEEDS[0];
}

const SPEED_MENU_LABELS = /^(playback speed|vitesse de lecture)$/i;

function isSpeedMenuLabel(text) {
  return SPEED_MENU_LABELS.test(text.trim());
}

const LIKE_AFTER_SECONDS = 30;
const MAX_PLAYED_STEP = 3;

function createPlayedCounter(threshold) {
  let previous = null;
  let played = 0;
  let reported = false;
  return {
    tick(currentTime, playing) {
      const delta = previous === null ? 0 : currentTime - previous;
      previous = currentTime;
      if (!playing || delta <= 0 || delta > MAX_PLAYED_STEP) return false;
      played += delta;
      if (played < threshold || reported) return false;
      reported = true;
      return true;
    },
    reset() {
      previous = null;
      played = 0;
      reported = false;
    },
  };
}

// Page layer.

const TOAST_ID = "yth-toast";
let toastTimer = null;

function toast(text, { error = false } = {}) {
  let el = document.getElementById(TOAST_ID);
  if (!el) {
    el = document.createElement("div");
    el.id = TOAST_ID;
    el.style.cssText =
      "position:fixed;bottom:24px;right:24px;z-index:2147483647;opacity:0;transform:translateY(8px);" +
      "padding:10px 18px;border-radius:8px;color:#fff;font:14px sans-serif;pointer-events:none;";
    document.documentElement.appendChild(el);
    el.getBoundingClientRect();
  }
  el.textContent = text;
  el.style.background = error ? "#c62828" : "rgba(33,33,33,0.97)";
  el.style.transition = "opacity 0.17s ease-out,transform 0.17s ease-out";
  el.style.opacity = "1";
  el.style.transform = "translateY(0)";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.style.transition = "opacity 0.15s ease-in,transform 0.15s ease-in";
    el.style.opacity = "0";
    el.style.transform = "translateY(8px)";
  }, 2000);
}

const gmStore = {
  get: (key) => GM_getValue(key),
  set: (key, value) => GM_setValue(key, value),
};

function currentVideo() {
  const player = unsafeWindow.movie_player;
  const id = new URLSearchParams(location.search).get("v");
  const response = player && player.getPlayerResponse && player.getPlayerResponse();
  const details = response && response.videoDetails;
  if (!id || !details || details.videoId !== id || !details.channelId) {
    return null;
  }
  return { id, channelId: details.channelId, player };
}

function pollUntil(find, token, isCurrent, errorMessage) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = () => {
      if (!isCurrent(token)) return resolve(null);
      const found = find();
      if (found) return resolve(found);
      if (Date.now() - started > 15000) return reject(new Error(errorMessage));
      setTimeout(tick, 250);
    };
    tick();
  });
}

function waitForVideo(token, isCurrent) {
  return pollUntil(currentVideo, token, isCurrent, "player not ready");
}

const BAR_ID = "yth-speed-bar";
const LIST_ID = "yth-speed-list";
const PILL_WIDTH = 48;
const PILL_HEIGHT = 32;
const PILL_GAP_TRIM = 4;
const BAR_CSS = `
#${BAR_ID} { display: inline-flex; align-items: center; vertical-align: top; height: 100%; position: relative; font-family: Roboto, Arial, sans-serif; }
#${BAR_ID} button { background: none; border: 0; color: rgba(255,255,255,0.8); cursor: pointer; font: inherit; font-size: 13px; padding: 0 8px; display: inline-flex; align-items: center; justify-content: center; height: 100%; }
#${BAR_ID} .yth-label { width: 3.6em; padding: 0; font-size: 14px; font-weight: 400; color: rgba(255,255,255,0.9); font-variant-numeric: tabular-nums; }
#${BAR_ID} svg { width: 24px; height: 24px; fill: #fff; }
#${BAR_ID} > button { position: relative; isolation: isolate; }
#${BAR_ID} > button::before { content: ""; position: absolute; z-index: -1; left: 50%; top: 50%; width: ${PILL_WIDTH}px; height: ${PILL_HEIGHT}px; transform: translate(-50%, -50%); border-radius: 16px; background: transparent; transition: background 0.15s; pointer-events: none; }
#${BAR_ID} > button:not(.yth-label):hover::before { background: rgba(255,255,255,0.12); }
#${LIST_ID} { display: none; position: absolute; z-index: 2147483647; transform: translateX(-50%); flex-direction: column; background: rgba(28,28,28,0.97); border-radius: 6px; padding: 4px 0; min-width: 68px; font-family: Roboto, Arial, sans-serif; }
#${LIST_ID}::after { content: ""; position: absolute; left: 0; right: 0; top: 100%; height: 8px; }
#${LIST_ID}.yth-open { display: flex; }
#${LIST_ID} button { background: none; border: 0; cursor: pointer; display: flex; align-items: center; justify-content: center; height: 24px; width: 100%; padding: 0 10px; color: #fff; font-size: 12px; border-radius: 0; }
#${LIST_ID} button:hover, #${LIST_ID} button.yth-active { background: rgba(255,255,255,0.15); }
`;

function showSpeed(bar, rate) {
  bar.querySelector(".yth-label").textContent = `${rate}x`;
  for (const button of bar.list.querySelectorAll("button")) {
    button.classList.toggle("yth-active", Number(button.dataset.speed) === rate);
  }
}

function ensureSpeedBar(player, getChannelId) {
  const controls = player.querySelector(".ytp-right-controls");
  if (!controls) throw new Error("player right controls not found");
  let bar = player.querySelector(`#${BAR_ID}`);
  if (!bar) {
    if (!document.getElementById(`${BAR_ID}-css`)) {
      const style = document.createElement("style");
      style.id = `${BAR_ID}-css`;
      style.textContent = BAR_CSS;
      document.head.appendChild(style);
    }
    bar = document.createElement("div");
    bar.id = BAR_ID;
    const choose = (speed) => {
      const channelId = getChannelId();
      if (!channelId) {
        toast("Speed not saved: channel unknown", { error: true });
        return;
      }
      chosenSpeed = speed;
      player.querySelector("video").playbackRate = speed;
      rememberSpeed(gmStore, channelId, speed);
      showSpeed(bar, speed);
    };
    const makeButton = (text, onClick) => {
      const button = document.createElement("button");
      button.textContent = text;
      button.addEventListener("click", onClick);
      return button;
    };
    const arrow = (paths, onClick) => {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("viewBox", "8 8 20 20");
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("class", "ytp-svg-fill");
      path.setAttribute("d", paths);
      svg.appendChild(path);
      const button = makeButton("", onClick);
      button.appendChild(svg);
      return button;
    };
    player.querySelector(`#${LIST_ID}`)?.remove();
    const list = document.createElement("div");
    list.id = LIST_ID;
    bar.list = list;
    for (const speed of SPEEDS) {
      const item = makeButton(`${speed}x`, () => {
        list.classList.remove("yth-open");
        choose(speed);
      });
      item.dataset.speed = String(speed);
      list.appendChild(item);
    }
    const label = makeButton("", () => {});
    label.className = "yth-label";
    const keepOpen = (event, other) => other === event.relatedTarget || other.contains(event.relatedTarget);
    label.addEventListener("mouseenter", () => {
      const playerBox = player.getBoundingClientRect();
      const labelBox = label.getBoundingClientRect();
      list.style.left = `${labelBox.left + labelBox.width / 2 - playerBox.left}px`;
      list.style.bottom = `${playerBox.bottom - labelBox.top + 6}px`;
      list.classList.add("yth-open");
    });
    label.addEventListener("mouseleave", (event) => {
      if (!keepOpen(event, list)) list.classList.remove("yth-open");
    });
    list.addEventListener("mouseleave", (event) => {
      if (!keepOpen(event, label)) list.classList.remove("yth-open");
    });
    bar.append(
      arrow("M 26,24 17.5,18 26,12 V 24 z M 17,12 V 24 L 8.5,18 17,12 z", () => choose(stepSpeed(player.querySelector("video").playbackRate, -1))),
      label,
      arrow("M 10,24 18.5,18 10,12 V 24 z M 19,12 V 24 L 27.5,18 19,12 z", () => choose(stepSpeed(player.querySelector("video").playbackRate, 1))),
    );
    controls.prepend(bar);
    new ResizeObserver(() => {
      if (!bar.offsetHeight) return;
      const pillOverhang = (PILL_WIDTH - bar.firstChild.offsetWidth) / 2;
      const gap = Math.max(0, (bar.offsetHeight - PILL_HEIGHT) / 2 - PILL_GAP_TRIM);
      bar.style.marginLeft = `${gap + pillOverhang}px`;
    }).observe(bar);
    player.appendChild(list);
  }
  return bar;
}

let currentChannelId = null;
let chosenSpeed = null;
const watchedElements = new WeakSet();

function keepSpeed(player, element) {
  if (watchedElements.has(element)) return;
  watchedElements.add(element);
  element.addEventListener("ratechange", () => {
    if (chosenSpeed !== null && element.playbackRate !== chosenSpeed) {
      element.playbackRate = chosenSpeed;
      return;
    }
    const bar = player.querySelector(`#${BAR_ID}`);
    if (bar) showSpeed(bar, element.playbackRate);
  });
}

function setUpSpeedBar(video) {
  currentChannelId = video.channelId;
  const bar = ensureSpeedBar(video.player, () => currentChannelId);
  const element = video.player.querySelector("video");
  chosenSpeed = speedForChannel(gmStore, video.channelId);
  keepSpeed(video.player, element);
  element.playbackRate = chosenSpeed;
  showSpeed(bar, element.playbackRate);
}

function hideSpeedMenuEntry(menu) {
  for (const item of menu.querySelectorAll(".ytp-menuitem")) {
    const label = item.querySelector(".ytp-menuitem-label");
    if (label && isSpeedMenuLabel(label.textContent)) item.style.display = "none";
  }
}

function setUpHideYoutubeSpeed(video) {
  const menu = video.player.querySelector(".ytp-settings-menu");
  if (!menu) throw new Error("player settings menu not found");
  if (menu.dataset.ythHidesSpeed) return;
  menu.dataset.ythHidesSpeed = "1";
  new MutationObserver(() => hideSpeedMenuEntry(menu)).observe(menu, { childList: true, subtree: true });
  hideSpeedMenuEntry(menu);
}

const LIKE_SELECTOR = "like-button-view-model button, #segmented-like-button button";
const DISLIKE_SELECTOR = "dislike-button-view-model button, #segmented-dislike-button button";
const likeCounter = createPlayedCounter(LIKE_AFTER_SECONDS);
const listening = new WeakSet();
let likeVideoId = null;

function likeCurrentVideo(videoId) {
  const page = document.querySelector("ytd-watch-flexy");
  const like = page && page.querySelector(LIKE_SELECTOR);
  const dislike = page && page.querySelector(DISLIKE_SELECTOR);
  if (!like || !dislike) {
    toast("Like failed: button not found", { error: true });
    return;
  }
  if (like.getAttribute("aria-pressed") === "true" || dislike.getAttribute("aria-pressed") === "true") {
    return;
  }
  like.click();
  setTimeout(() => {
    if (likeVideoId !== videoId) return;
    if (like.getAttribute("aria-pressed") === "true") toast("Video liked");
    else toast("Like failed: click had no effect", { error: true });
  }, 1000);
}

function setUpAutoLike(video) {
  likeVideoId = video.id;
  const element = video.player.querySelector("video");
  if (!element) throw new Error("video element not found");
  if (listening.has(element)) return;
  listening.add(element);
  element.addEventListener("timeupdate", () => {
    if (!likeVideoId || video.player.classList.contains("ad-showing")) return;
    if (likeCounter.tick(element.currentTime, !element.paused)) {
      likeCurrentVideo(likeVideoId);
    }
  });
}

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

let navigation = 0;

async function onNavigate() {
  const token = ++navigation;
  currentChannelId = null;
  chosenSpeed = null;
  likeVideoId = null;
  likeCounter.reset();
  if (!isVideoPage(location.pathname)) return;
  const video = await waitForVideo(token, (t) => t === navigation);
  if (!video) return;
  for (const setUp of [setUpAutoLike, setUpSpeedBar, setUpHideYoutubeSpeed]) {
    try {
      setUp(video);
    } catch (error) {
      console.error("[youtube-helper]", error);
    }
  }
}

function installNavigationHandler() {
  document.addEventListener("yt-navigate-finish", () => {
    onNavigate().catch((error) => console.error("[youtube-helper]", error));
  });
}

if (typeof module !== "undefined") {
  module.exports = { isVideoPage, SPEEDS, stepSpeed, isSpeedMenuLabel, speedForChannel, rememberSpeed, createPlayedCounter };
} else {
  installShortsStylesheet();
  installNavigationHandler();
}
