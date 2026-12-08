// ==UserScript==
// @name         YouTube helper
// @namespace    https://github.com/secardia/youtube-helper
// @version      0.7.0
// @description  Hides Shorts and the Most relevant shelf of Subscriptions; speed control remembered per channel; frame and speed shortcuts; auto like after 30 s; Watch Later cleanup at 90% watched; button copying a yt-dlp command.
// @author       Aurélien Secardin
// @license      MIT
// @homepageURL  https://github.com/secardia/youtube-helper
// @supportURL   https://github.com/secardia/youtube-helper/issues
// @icon         data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PHJlY3QgeD0iMiIgeT0iMiIgd2lkdGg9IjYwIiBoZWlnaHQ9IjYwIiByeD0iMTQiIGZpbGw9IiNFMjRCNEEiLz48cGF0aCBkPSJNMTQgMjJsMTIgMTAtMTIgMTAiIGZpbGw9Im5vbmUiIHN0cm9rZT0iI2ZmZiIgc3Ryb2tlLXdpZHRoPSI2IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiLz48cGF0aCBkPSJNMzEgNDRoMTkiIHN0cm9rZT0iI2ZmZiIgc3Ryb2tlLXdpZHRoPSI2IiBzdHJva2UtbGluZWNhcD0icm91bmQiLz48L3N2Zz4=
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

function createRemovalQueue({ send, sleep, retryDelays = [300, 600] }) {
  let pending = [];
  let running = false;

  async function sendWithRetry(ids) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await send(ids);
      } catch (error) {
        if (error.status !== 409 || attempt >= retryDelays.length) throw error;
        await sleep(retryDelays[attempt]);
      }
    }
  }

  async function drain() {
    running = true;
    while (pending.length) {
      const batch = pending;
      pending = [];
      try {
        await sendWithRetry([...new Set(batch.map((entry) => entry.id))]);
        for (const entry of batch) entry.resolve();
      } catch (error) {
        for (const entry of batch) entry.reject(error);
      }
    }
    running = false;
  }

  return {
    remove(id) {
      return new Promise((resolve, reject) => {
        pending.push({ id, resolve, reject });
        if (!running) drain();
      });
    },
  };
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

const WATCHED_RATIO_PERCENT = 90;

function watchedEnough(currentTime, duration) {
  if (!Number.isFinite(duration) || duration <= 0) return false;
  return currentTime * 100 >= duration * WATCHED_RATIO_PERCENT;
}

function xtagValue(xtags, key) {
  let decoded;
  try {
    decoded = atob(xtags.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return null;
  }
  const match = decoded.match(new RegExp(`${key}\\x12[\\s\\S]([A-Za-z0-9-]+)`));
  return match ? match[1] : null;
}

function originalLanguage(playerResponse) {
  const formats = (playerResponse && playerResponse.streamingData && playerResponse.streamingData.adaptiveFormats) || [];
  const dubbed = formats.some((format) => format.audioTrack);
  for (const format of formats) {
    if (format.xtags && xtagValue(format.xtags, "acont") === "original") {
      const language = xtagValue(format.xtags, "lang");
      if (language) return language;
    }
  }
  if (dubbed) return null;
  const tracks =
    (playerResponse && playerResponse.captions && playerResponse.captions.playerCaptionsTracklistRenderer &&
      playerResponse.captions.playerCaptionsTracklistRenderer.captionTracks) || [];
  const spoken = [...new Set(tracks.filter((track) => track.kind === "asr").map((track) => track.languageCode))];
  return spoken.length === 1 ? spoken[0] : null;
}

const SHORTCUTS = { ",": "frame-back", ";": "frame-forward", h: "speed-down", m: "speed-up" };

function shortcutAction({ key, ctrlKey, metaKey, altKey, editable }) {
  if (ctrlKey || metaKey || altKey || editable) return null;
  return SHORTCUTS[(key || "").toLowerCase()] || null;
}

function frameRate(playerResponse, height) {
  const formats = (playerResponse && playerResponse.streamingData && playerResponse.streamingData.adaptiveFormats) || [];
  const format = formats.find((f) => f.mimeType && f.mimeType.startsWith("video/") && f.height === height && f.fps);
  return format ? format.fps : null;
}

function isEnglish(language) {
  return typeof language === "string" && /^en(-|$)/i.test(language);
}

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function downloadCommand(videoId, { englishSubs = false } = {}) {
  if (typeof videoId !== "string" || !VIDEO_ID.test(videoId)) {
    throw new Error(`invalid video id: ${videoId}`);
  }
  return (
    "yt-dlp " +
    "-f 'bv*[height<=1080]+ba[ext=m4a]/b[height<=1080]' " +
    "-S 'res,vcodec:h264' " +
    "--merge-output-format mp4 " +
    "-P ~/Downloads " +
    "-o '%(title)s [%(id)s].%(ext)s' " +
    "--no-mtime --embed-metadata --embed-chapters " +
    "--retries infinite --fragment-retries infinite --extractor-retries infinite " +
    "--retry-sleep http:exp=1:30 --retry-sleep fragment:exp=1:30 --retry-sleep extractor:exp=1:30 " +
    "--continue --no-playlist " +
    (englishSubs ? "--write-subs --write-auto-subs --sub-langs en --embed-subs --compat-options no-keep-subs " +
        "--postprocessor-args 'EmbedSubtitle:-disposition:s:0 default' " : "") +
    `'https://www.youtube.com/watch?v=${videoId}'`
  );
}

// Page layer.

function addStyle(id, css) {
  if (document.getElementById(id)) return;
  const style = document.createElement("style");
  style.id = id;
  style.textContent = css;
  document.documentElement.appendChild(style);
}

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
    addStyle(`${BAR_ID}-css`, BAR_CSS);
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
    bar.choose = choose;
    const makeButton = (text, onClick) => {
      const button = document.createElement("button");
      button.textContent = text;
      button.addEventListener("mousedown", (event) => {
        event.preventDefault();
        player.focus();
      });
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

function isEditable(target) {
  return target instanceof Element && (target.isContentEditable || target.matches("input, textarea, select"));
}

function stepFrame(video, direction) {
  const element = video.player.querySelector("video");
  const fps = frameRate(video.player.getPlayerResponse(), element.videoHeight);
  if (!fps) throw new Error(`frame rate unknown for height ${element.videoHeight}`);
  element.pause();
  element.currentTime = Math.max(0, element.currentTime + direction / fps);
}

function stepSpeedByKey(video, direction) {
  const bar = video.player.querySelector(`#${BAR_ID}`);
  if (!bar) throw new Error("speed control not found");
  const speed = stepSpeed(video.player.querySelector("video").playbackRate, direction);
  bar.choose(speed);
  toast(`${speed}x`);
}

function onShortcut(event) {
  if (!isVideoPage(location.pathname)) return;
  const action = shortcutAction({ key: event.key, ctrlKey: event.ctrlKey, metaKey: event.metaKey, altKey: event.altKey, editable: isEditable(event.target) });
  if (!action) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  try {
    const video = currentVideo();
    if (!video) throw new Error("player not ready");
    if (action === "frame-back") stepFrame(video, -1);
    if (action === "frame-forward") stepFrame(video, 1);
    if (action === "speed-down") stepSpeedByKey(video, -1);
    if (action === "speed-up") stepSpeedByKey(video, 1);
  } catch (error) {
    console.error("[youtube-helper]", error);
    toast("Shortcut failed", { error: true });
  }
}

function installShortcuts() {
  window.addEventListener("keydown", onShortcut, true);
}

const COPY_BUTTON_ID = "yth-copy-command";
const ACTIONS_SELECTOR = "#top-level-buttons-computed";

async function copyDownloadCommand() {
  try {
    const id = new URLSearchParams(location.search).get("v");
    const video = currentVideo();
    if (!video || video.id !== id) throw new Error("player not ready for this video");
    const response = video.player.getPlayerResponse();
    if (!response) throw new Error("player response missing");
    const englishSubs = isEnglish(originalLanguage(response));
    await navigator.clipboard.writeText(downloadCommand(id, { englishSubs }));
    toast("Commande copiée");
  } catch (error) {
    console.error("[youtube-helper]", error);
    toast("Copy failed", { error: true });
  }
}

function findActionsRow() {
  const page = document.querySelector("ytd-watch-flexy");
  return page && page.querySelector(ACTIONS_SELECTOR);
}

function waitForActionsRow(token, isCurrent) {
  return pollUntil(findActionsRow, token, isCurrent, "video actions row not found");
}

const COPY_ICON_PATH =
  "M4 4h16a2 2 0 012 2v12a2 2 0 01-2 2H4a2 2 0 01-2-2V6a2 2 0 012-2Zm0 2v12h16V6H4Z" +
  "M6.3 9l3.4 3-3.4 3-1.1-1.2L7.4 12l-2.2-1.8L6.3 9ZM11 13.5h5V15h-5Z";
const COPY_LABEL = "Copier la commande yt-dlp";

function keepCopyIcon(button) {
  const apply = () => {
    const path = button.querySelector("svg path");
    if (path && path.getAttribute("d") !== COPY_ICON_PATH) path.setAttribute("d", COPY_ICON_PATH);
  };
  new MutationObserver(apply).observe(button, { childList: true, subtree: true, attributes: true, attributeFilter: ["d"] });
  apply();
}

function addCopyButton(actions) {
  if (actions.querySelector(`#${COPY_BUTTON_ID}`)) return;
  const button = unsafeWindow.document.createElement("yt-button-view-model");
  button.id = COPY_BUTTON_ID;
  button.scopingClassName = "ytd-menu-renderer";
  button.className = "style-scope ytd-menu-renderer";
  button.data = {
    iconName: "CODE",
    accessibilityText: COPY_LABEL,
    tooltip: COPY_LABEL,
    style: "BUTTON_VIEW_MODEL_STYLE_MONO",
    type: "BUTTON_VIEW_MODEL_TYPE_TONAL",
    buttonSize: "BUTTON_VIEW_MODEL_SIZE_DEFAULT",
    state: "BUTTON_VIEW_MODEL_STATE_ACTIVE",
    isFullWidth: false,
  };
  button.addEventListener("click", copyDownloadCommand);
  actions.appendChild(button);
  keepCopyIcon(button);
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

const watchLaterListening = new WeakSet();
let watchLaterVideoId = null;
let watchLaterDone = false;

async function sapisidAuthorization(origin) {
  const match = document.cookie.match(/(?:^|;\s*)SAPISID=([^;]+)/);
  if (!match) throw new Error("not signed in: SAPISID cookie missing");
  const timestamp = Math.floor(Date.now() / 1000);
  const data = new TextEncoder().encode(`${timestamp} ${match[1]} ${origin}`);
  const digest = await crypto.subtle.digest("SHA-1", data);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return `SAPISIDHASH ${timestamp}_${hex}`;
}

async function sendWatchLaterRemoval(videoIds) {
  const ytcfg = unsafeWindow.ytcfg;
  const key = ytcfg && ytcfg.get("INNERTUBE_API_KEY");
  const context = ytcfg && ytcfg.get("INNERTUBE_CONTEXT");
  if (!key || !context) throw new Error("ytcfg not available");
  const sessionIndex = ytcfg.get("SESSION_INDEX");
  if (sessionIndex === undefined || sessionIndex === null) throw new Error("SESSION_INDEX not available");
  const pageId = ytcfg.get("DELEGATED_SESSION_ID");
  const origin = location.origin;
  const response = await fetch(`${origin}/youtubei/v1/browse/edit_playlist?key=${encodeURIComponent(key)}`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      Authorization: await sapisidAuthorization(origin),
      "X-Origin": origin,
      "X-Goog-AuthUser": String(sessionIndex),
      ...(pageId ? { "X-Goog-PageId": String(pageId) } : {}),
      "X-Youtube-Client-Name": String(ytcfg.get("INNERTUBE_CONTEXT_CLIENT_NAME")),
      "X-Youtube-Client-Version": String(ytcfg.get("INNERTUBE_CONTEXT_CLIENT_VERSION")),
    },
    body: JSON.stringify({
      context,
      playlistId: "WL",
      actions: videoIds.map((removedVideoId) => ({ action: "ACTION_REMOVE_VIDEO_BY_VIDEO_ID", removedVideoId })),
    }),
  });
  if (!response.ok) {
    throw Object.assign(new Error(`edit_playlist answered ${response.status}`), { status: response.status });
  }
  const body = await response.json();
  if (body.status !== "STATUS_SUCCEEDED") throw new Error(`edit_playlist status: ${body.status}`);
}

const watchLaterQueue = createRemovalQueue({
  send: sendWatchLaterRemoval,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});

async function runWatchLaterRemoval(videoId) {
  try {
    await watchLaterQueue.remove(videoId);
    toast("Removed from Watch Later");
  } catch (error) {
    console.error("[youtube-helper]", error);
    toast("Watch Later removal failed", { error: true });
  }
}

function setUpWatchLater(video) {
  watchLaterVideoId = video.id;
  const element = video.player.querySelector("video");
  if (!element) throw new Error("video element not found");
  if (watchLaterListening.has(element)) return;
  watchLaterListening.add(element);
  element.addEventListener("timeupdate", () => {
    if (!watchLaterVideoId || watchLaterDone || video.player.classList.contains("ad-showing")) return;
    if (!watchedEnough(element.currentTime, element.duration)) return;
    watchLaterDone = true;
    runWatchLaterRemoval(watchLaterVideoId);
  });
}

const TRASH_PATH = "M19 3h-4V2a1 1 0 00-1-1h-4a1 1 0 00-1 1v1H5a2 2 0 00-2 2h18a2 2 0 00-2-2ZM6 19V7H4v12a4 4 0 004 4h8a4 4 0 004-4V7h-2v12a2 2 0 01-2 2H8a2 2 0 01-2-2Zm4-11a1 1 0 00-1 1v8a1 1 0 102 0V9a1 1 0 00-1-1Zm4 0a1 1 0 00-1 1v8a1 1 0 002 0V9a1 1 0 00-1-1Z";
const TRASH_CSS = `
*:has(> .yth-trash) { display: flex !important; flex-direction: row !important; align-items: flex-start; justify-content: flex-end; }
.yth-trash { background: none; border: 0; cursor: pointer; width: 40px; height: 40px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; color: var(--yt-spec-text-primary, #fff); flex: none; }
.yth-trash:hover { background: var(--yt-spec-mouse-over-background, rgba(255,255,255,0.1)); }
.yth-trash svg { width: 24px; height: 24px; fill: currentColor; pointer-events: none; }
`;

function rowVideoId(row) {
  const link = row.querySelector('a[href*="/watch?v="]');
  const id = link && new URL(link.href, location.origin).searchParams.get("v");
  if (!id) throw new Error("video id not found in row");
  return id;
}

async function removeRow(row) {
  if (row.style.display === "none") return;
  try {
    const id = rowVideoId(row);
    row.style.display = "none";
    await watchLaterQueue.remove(id);
    row.remove();
    toast("Removed from Watch Later");
  } catch (error) {
    console.error("[youtube-helper]", error);
    row.style.display = "";
    toast("Watch Later removal failed", { error: true });
  }
}

function makeTrashButton(row) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", TRASH_PATH);
  svg.appendChild(path);
  const button = document.createElement("button");
  button.className = "yth-trash";
  button.appendChild(svg);
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", (event) => {
    event.preventDefault();
    event.stopPropagation();
    removeRow(row);
  });
  return button;
}

function addTrashButtons(list) {
  for (const row of list.querySelectorAll("ytd-playlist-video-renderer")) {
    if (row.querySelector(".yth-trash")) continue;
    const menu = row.querySelector("ytd-menu-renderer");
    if (menu) menu.parentNode.insertBefore(makeTrashButton(row), menu);
  }
}

const trashObserved = new WeakSet();

async function setUpWatchLaterPage(token) {
  if (!isWatchLaterPage(location.pathname, location.search)) return;
  addStyle("yth-trash-css", TRASH_CSS);
  const list = await pollUntil(
    () => document.querySelector("ytd-browse ytd-playlist-video-list-renderer"),
    token,
    (t) => t === navigation,
    "watch later list not found",
  );
  if (!list) return;
  addTrashButtons(list);
  if (trashObserved.has(list)) return;
  trashObserved.add(list);
  new MutationObserver(() => addTrashButtons(list)).observe(list, { childList: true, subtree: true });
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
  addStyle("yth-shorts-css", SHORTS_CSS);
}

// The Subscriptions page opens on a "Most relevant" shelf picked by YouTube; the feed below it is newest first.
const SUBSCRIPTIONS_CSS = `
ytd-rich-section-renderer[page-subtype="subscriptions"]:has(ytd-rich-shelf-renderer) {
  display: none !important;
}
`;

function installSubscriptionsStylesheet() {
  addStyle("yth-subscriptions-css", SUBSCRIPTIONS_CSS);
}

let navigation = 0;

async function onNavigate() {
  const token = ++navigation;
  currentChannelId = null;
  chosenSpeed = null;
  likeVideoId = null;
  likeCounter.reset();
  watchLaterVideoId = null;
  watchLaterDone = false;
  if (!isVideoPage(location.pathname)) return;
  const video = await waitForVideo(token, (t) => t === navigation);
  if (!video) return;
  for (const setUp of [setUpAutoLike, setUpSpeedBar, setUpHideYoutubeSpeed, setUpWatchLater]) {
    try {
      setUp(video);
    } catch (error) {
      console.error("[youtube-helper]", error);
    }
  }
  try {
    const actions = await waitForActionsRow(token, (t) => t === navigation);
    if (actions) addCopyButton(actions);
  } catch (error) {
    console.error("[youtube-helper]", error);
    toast("Copy button failed: actions row not found", { error: true });
  }
}

function installNavigationHandler() {
  document.addEventListener("yt-navigate-finish", () => {
    onNavigate().catch((error) => console.error("[youtube-helper]", error));
    setUpWatchLaterPage(navigation).catch((error) => console.error("[youtube-helper]", error));
  });
}

if (typeof module !== "undefined") {
  module.exports = { isVideoPage, isWatchLaterPage, SPEEDS, stepSpeed, isSpeedMenuLabel, speedForChannel, rememberSpeed, createPlayedCounter, watchedEnough, downloadCommand, createRemovalQueue, originalLanguage, isEnglish, shortcutAction, frameRate };
} else {
  installShortsStylesheet();
  installSubscriptionsStylesheet();
  installNavigationHandler();
  installShortcuts();
}
