// App state, playback loop, UI wiring and tooltip.

import { EarthquakeGlobe } from './globe.js';
import { loadSnapshot, fetchLiveRecent, fetchFullYear, DAY_MS } from './data.js';
import {
  DAYS_IN_WINDOW,
  computeStats,
  fmtDate,
  fmtDateTimeUTC,
  fmtDepth,
  fmtInt,
  fmtMag,
  fmtRange,
} from './format.js';
import { legendFor } from './colors.js';

const PLAY_SECONDS = 55; // time for one full year at 1x speed
const DAYS_PER_SECOND = DAYS_IN_WINDOW / PLAY_SECONDS;

const $ = (id) => document.getElementById(id);

const ui = {
  canvas: $('globe'),
  status: $('status'),
  statusText: $('status-text'),
  statsRange: $('stats-range'),
  statTotal: $('stat-total'),
  statShown: $('stat-shown'),
  statBigMag: $('stat-big-mag'),
  statBigPlace: $('stat-big-place'),
  statBigDate: $('stat-big-date'),
  stat24h: $('stat-24h'),
  regions: $('regions'),
  mag: $('mag'),
  magOut: $('mag-out'),
  legendBar: $('legend-bar'),
  legendLabels: $('legend-labels'),
  legendTitle: $('legend-title'),
  resetView: $('reset-view'),
  refresh: $('refresh'),
  play: $('play'),
  scrub: $('scrub'),
  dateLabel: $('date-label'),
  dayLabel: $('day-label'),
  tooltip: $('tooltip'),
  ttPlace: $('tt-place'),
  ttMag: $('tt-mag'),
  ttDepth: $('tt-depth'),
  ttTime: $('tt-time'),
  ttLink: $('tt-link'),
  fatal: $('fatal'),
};

const state = {
  events: [],
  window: { start: Date.now() - 365 * DAY_MS, end: Date.now() },
  minMag: -1,
  colorMode: 'depth',
  day: 0,
  playing: false,
  speed: 1,
  source: 'loading', // loading | snapshot | live | refreshing | error
  snapshotEnd: null,
  filteredTimes: null,
  stats: null,
  hover: null,
  dragging: false,
  lastShown: -1,
  lastDay: -1,
  liveBusy: false,
};

let globe;

/* ---------------- status chip ---------------- */

const STATUS_LABEL = {
  loading: () => 'Loading data…',
  refreshing: () => 'Refreshing latest quakes from USGS…',
  error: (s) => `USGS unavailable — using bundled snapshot (${fmtDate(s.snapshotEnd)})`,
  snapshot: (s) => `Bundled USGS snapshot · ${fmtDate(s.snapshotEnd)} (live data unavailable)`,
  live: (s) => `Live from USGS · ${_liveStamp(s)}`,
};

function _liveStamp() {
  const d = new Date();
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')} UTC`;
}

function setStatus(key, extra) {
  state.source = key;
  ui.status.dataset.state = key === 'refreshing' ? 'refreshing' : key;
  ui.statusText.textContent = STATUS_LABEL[key](state, extra);
}

/* ---------------- data set handling ---------------- */

function setDataset({ events, window: win, source }) {
  state.events = events;
  state.window = win;
  if (source) state.source = source;

  const legend = globe.setData(events, win.start, win.end);
  applyLegend(legend);
  globe.setFilter(state.minMag);
  globe.setProgress(state.day / DAYS_IN_WINDOW);

  ui.statsRange.textContent = fmtRange(win.start, win.end);
  rebuildFiltered();
  updateTimeline(true);
}

/** Recompute everything that depends on the magnitude filter. */
function rebuildFiltered() {
  const { events } = state;
  // A slider value of -1 means "all magnitudes", including negative magnitudes.
  const minMag = state.minMag <= -1 ? -99 : state.minMag;
  const span = Math.max(1, state.window.end - state.window.start);
  const times = [];
  for (let i = 0; i < events.length; i++) {
    if (events[i].mag >= minMag) times.push((events[i].t - state.window.start) / span);
  }
  times.sort((a, b) => a - b);
  state.filteredTimes = Float32Array.from(times);
  state.statNow = Date.now();
  state.stats = computeStats(events, minMag, state.statNow);
  renderStats();
  state.lastShown = -1;
  updateShown();
}

function upperBound(arr, value) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= value) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function renderStats() {
  const s = state.stats;
  ui.statTotal.textContent = fmtInt(s.total);
  ui.stat24h.textContent = fmtInt(s.last24h);
  if (s.biggest) {
    ui.statBigMag.textContent = `M ${fmtMag(s.biggest.mag)}`;
    ui.statBigPlace.textContent = s.biggest.place;
    ui.statBigDate.textContent = fmtDateTimeUTC(s.biggest.t);
  } else {
    ui.statBigMag.textContent = 'M —';
    ui.statBigPlace.textContent = 'No quake at this magnitude';
    ui.statBigDate.textContent = '';
  }

  ui.regions.textContent = '';
  for (const r of s.regions) {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'region-name';
    name.textContent = r.name;
    name.title = r.name;
    const count = document.createElement('span');
    count.className = 'region-count';
    count.textContent = fmtInt(r.count);
    const bar = document.createElement('span');
    bar.className = 'region-bar';
    const fill = document.createElement('i');
    fill.style.width = `${Math.max(3, (r.count / Math.max(1, s.topCount)) * 100)}%`;
    bar.appendChild(fill);
    li.append(name, count, bar);
    ui.regions.appendChild(li);
  }
}

function updateShown() {
  const progress = state.day / DAYS_IN_WINDOW;
  const shown = state.filteredTimes ? upperBound(state.filteredTimes, progress + 1e-9) : 0;
  if (shown !== state.lastShown) {
    state.lastShown = shown;
    ui.statShown.textContent = fmtInt(shown);
  }
}

/* ---------------- legend ---------------- */

function applyLegend(legend) {
  const l = legend || legendFor(state.colorMode);
  ui.legendBar.style.background = l.gradient;
  ui.legendLabels.textContent = '';
  for (const label of l.labels) {
    const span = document.createElement('span');
    span.textContent = label;
    ui.legendLabels.appendChild(span);
  }
  if (ui.legendTitle) ui.legendTitle.textContent = l.title;
}

/* ---------------- timeline ---------------- */

function setDay(day) {
  state.day = Math.min(DAYS_IN_WINDOW, Math.max(0, day));
  globe.setProgress(state.day / DAYS_IN_WINDOW);
  updateTimeline(true);
  updateShown();
}

function updateTimeline(force) {
  const dayInt = Math.round(state.day);
  const progress = state.day / DAYS_IN_WINDOW;
  const t = state.window.start + progress * (state.window.end - state.window.start);

  if (force || dayInt !== state.lastDay) {
    state.lastDay = dayInt;
    ui.scrub.value = String(dayInt);
    ui.scrub.style.setProperty('--fill', `${(dayInt / DAYS_IN_WINDOW) * 100}%`);
    ui.dateLabel.textContent = fmtDate(t);
    ui.dayLabel.textContent = `Day ${dayInt} / ${DAYS_IN_WINDOW}`;
  }

  const playState = state.playing ? 'playing' : state.day >= DAYS_IN_WINDOW ? 'ended' : 'paused';
  if (ui.play.dataset.state !== playState) {
    ui.play.dataset.state = playState;
    ui.play.setAttribute('aria-label', playState === 'playing' ? 'Pause' : playState === 'ended' ? 'Replay' : 'Play');
  }
}

function setPlaying(playing) {
  if (playing && state.day >= DAYS_IN_WINDOW) state.day = 0;
  state.playing = playing;
  if (!playing) hideTooltip();
  updateTimeline(true);
}

/* ---------------- tooltip ---------------- */

function showTooltip(hit) {
  const e = hit.event;
  ui.ttPlace.textContent = e.place;
  ui.ttMag.textContent = `M ${e.mag.toFixed(1)}`;
  ui.ttDepth.textContent = fmtDepth(e.depth);
  ui.ttTime.textContent = fmtDateTimeUTC(e.t);
  ui.ttLink.href = `https://earthquake.usgs.gov/earthquakes/eventpage/${encodeURIComponent(e.id)}`;

  const { width, height } = globe.viewport();
  ui.tooltip.hidden = false;
  const tw = ui.tooltip.offsetWidth;
  const th = ui.tooltip.offsetHeight;
  let x = hit.screenX + 20;
  let y = hit.screenY + 18;
  if (x + tw + 10 > width) x = hit.screenX - tw - 20;
  if (y + th + 10 > height) y = hit.screenY - th - 14;
  x = Math.max(10, x);
  y = Math.max(10, y);
  ui.tooltip.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  ui.tooltip.classList.add('linked');
}

function hideTooltip() {
  ui.tooltip.hidden = true;
  ui.tooltip.classList.remove('linked');
  state.hover = null;
  if (globe) globe.setHover(-1);
  ui.canvas.classList.remove('hovering');
}

/* ---------------- live data ---------------- */

async function refreshRecent(snapshot) {
  if (state.liveBusy) return;
  state.liveBusy = true;
  setStatus('refreshing');
  try {
    const res = await fetchLiveRecent(snapshot, Date.now());
    state.snapshotEnd = snapshot.snapshotEnd;
    setDataset({ events: res.events, window: res.window });
    setStatus('live');
  } catch (err) {
    console.warn('[earthquake-globe] live refresh failed, staying on the bundled snapshot:', err);
    setStatus('snapshot');
  } finally {
    state.liveBusy = false;
  }
}

async function reloadFullYear() {
  if (state.liveBusy) return;
  state.liveBusy = true;
  ui.refresh.disabled = true;
  ui.refresh.textContent = 'Fetching…';
  setStatus('refreshing');
  try {
    const res = await fetchFullYear(Date.now(), ({ done, total, label }) => {
      ui.statusText.textContent = `Refreshing from USGS… ${done}/${total} months (${label})`;
    });
    state.snapshotEnd = Date.now();
    setDataset({ events: res.events, window: res.window });
    setStatus('live');
  } catch (err) {
    console.warn('[earthquake-globe] full reload failed, keeping current data:', err);
    setStatus(state.source === 'live' ? 'live' : 'snapshot');
  } finally {
    state.liveBusy = false;
    ui.refresh.disabled = false;
    ui.refresh.textContent = 'Reload year from USGS';
  }
}

/* ---------------- events ---------------- */

function bindUi() {
  // Play / pause
  ui.play.addEventListener('click', () => setPlaying(!state.playing));

  // Scrubber: dragging pauses the replay.
  ui.scrub.addEventListener('input', () => {
    state.playing = false;
    setDay(Number(ui.scrub.value));
  });

  // Magnitude filter (the slider starts at -1, which means "all magnitudes")
  const onMag = () => {
    state.minMag = Number(ui.mag.value);
    const min = Number(ui.mag.min);
    const max = Number(ui.mag.max);
    ui.magOut.textContent = state.minMag <= min ? 'All' : `M ${state.minMag.toFixed(1)}+`;
    ui.mag.style.setProperty('--fill', `${((state.minMag - min) / (max - min)) * 100}%`);
    globe.setFilter(state.minMag);
    hideTooltip();
    rebuildFiltered();
  };
  ui.mag.addEventListener('input', onMag);

  // Colour mode
  for (const btn of document.querySelectorAll('[data-mode]')) {
    btn.addEventListener('click', () => {
      state.colorMode = btn.dataset.mode;
      for (const b of document.querySelectorAll('[data-mode]')) {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      }
      applyLegend(globe.setColorMode(state.colorMode));
    });
  }

  // Speed
  for (const btn of document.querySelectorAll('[data-speed]')) {
    btn.addEventListener('click', () => {
      state.speed = Number(btn.dataset.speed);
      for (const b of document.querySelectorAll('[data-speed]')) {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', String(on));
      }
    });
  }

  ui.resetView.addEventListener('click', () => {
    hideTooltip();
    globe.resetView();
  });
  ui.refresh.addEventListener('click', reloadFullYear);

  // Pointer: drag state, hover picking, tooltip linking
  ui.canvas.addEventListener('pointerdown', () => {
    state.dragging = true;
    ui.canvas.classList.add('dragging');
    hideTooltip();
  });
  window.addEventListener('pointerup', () => {
    state.dragging = false;
    ui.canvas.classList.remove('dragging');
  });
  ui.canvas.addEventListener('pointermove', (ev) => {
    if (ev.pointerType === 'touch') return;
    state.pointer = { x: ev.clientX, y: ev.clientY };
  });
  // Keep the tooltip open long enough to click the "View on USGS" link.
  let hideTimer = 0;
  const cancelHide = () => {
    clearTimeout(hideTimer);
    hideTimer = 0;
  };
  ui.canvas.addEventListener('pointerenter', cancelHide);
  ui.canvas.addEventListener('pointerleave', () => {
    state.pointer = null;
    cancelHide();
    hideTimer = setTimeout(hideTooltip, 280);
  });
  ui.tooltip.addEventListener('pointerenter', cancelHide);
  ui.tooltip.addEventListener('pointerleave', hideTooltip);

  // Keyboard
  window.addEventListener('keydown', (ev) => {
    if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLButtonElement) return;
    if (ev.code === 'Space') {
      ev.preventDefault();
      setPlaying(!state.playing);
    } else if (ev.code === 'ArrowRight') {
      state.playing = false;
      setDay(Math.round(state.day) + 1);
    } else if (ev.code === 'ArrowLeft') {
      state.playing = false;
      setDay(Math.round(state.day) - 1);
    }
  });
}

let lastFrame = performance.now();
function frame(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  lastFrame = now;

  if (state.playing) {
    state.day += dt * DAYS_PER_SECOND * state.speed;
    if (state.day >= DAYS_IN_WINDOW) {
      state.day = DAYS_IN_WINDOW;
      state.playing = false;
    }
    globe.setProgress(state.day / DAYS_IN_WINDOW);
    updateTimeline(false);
    updateShown();
  }

  // Hover picking, at most once per frame. A hovered quake freezes the spin.
  if (state.pointer && !state.dragging) {
    const pt = state.pointer;
    state.pointer = null;
    const hit = globe.pick(pt.x, pt.y);
    if (hit) {
      showTooltip({ ...hit, screenX: pt.x, screenY: pt.y });
      state.hover = hit.index;
      globe.setHover(hit.index);
      ui.canvas.classList.add('hovering');
    } else if (state.hover !== null) {
      hideTooltip();
    }
  }

  globe.update(dt, state.dragging);
  requestAnimationFrame(frame);
}

/* ---------------- boot ---------------- */

async function boot() {
  try {
    globe = new EarthquakeGlobe(ui.canvas);
  } catch (err) {
    console.error(err);
    ui.fatal.hidden = false;
    ui.fatal.textContent = 'WebGL is not available in this browser, so the globe cannot be shown.';
    ui.status.dataset.state = 'error';
    ui.statusText.textContent = 'WebGL not available';
    return;
  }

  bindUi();
  setStatus('loading');
  ui.scrub.style.setProperty('--fill', '0%');
  ui.mag.style.setProperty('--fill', '0%');
  applyLegend();

  let snapshot;
  try {
    snapshot = await loadSnapshot();
  } catch (err) {
    console.error(err);
    ui.fatal.hidden = false;
    ui.fatal.textContent = 'Could not load the bundled earthquake snapshot (data/manifest.json). Serve this folder with "npm start" instead of opening index.html directly.';
    ui.status.dataset.state = 'error';
    ui.statusText.textContent = 'Snapshot not found';
    return;
  }

  state.snapshotEnd = snapshot.snapshotEnd;
  setDataset({ events: snapshot.events, window: snapshot.window });
  setStatus('snapshot');
  setPlaying(true);

  // Expose a small API for the screenshot script and for debugging.
  window.earthquakeGlobe = {
    state,
    globe,
    setDay: (d) => {
      setPlaying(false);
      setDay(d);
      globe.update(0, false);
    },
    setColorMode: (mode) => {
      const btn = document.querySelector(`[data-mode="${mode}"]`);
      if (btn) btn.click();
    },
    setMinMag: (m) => {
      ui.mag.value = String(m);
      ui.mag.dispatchEvent(new Event('input'));
    },
    setPlaying: (p) => setPlaying(p),
    isReady: () => state.events.length > 0,
  };

  requestAnimationFrame((t) => {
    lastFrame = t;
    frame(t);
  });

  // When online, replace the newest month with live USGS data.
  if (navigator.onLine !== false) refreshRecent(snapshot);
}

boot();
