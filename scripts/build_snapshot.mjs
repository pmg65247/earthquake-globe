#!/usr/bin/env node
// Builds the bundled USGS earthquake snapshot in data/.
//
// It downloads every earthquake from the USGS FDSN event service for the last
// 365 days, one calendar month per request (the service caps a single query at
// 20,000 events, and a full year has about 140,000 events).
//
// Usage: node scripts/build_snapshot.mjs [--days 365] [--end 2026-12-25T00:00:00Z]

import { mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA_DIR = path.join(ROOT, 'data');
const MONTHS_DIR = path.join(DATA_DIR, 'months');
const API = 'https://earthquake.usgs.gov/fdsnws/event/1/query';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const DAY_MS = 86_400_000;
const days = Number(arg('days', '365'));
const endArg = arg('end', '');
const end = endArg ? new Date(endArg) : new Date();
// Round the live edge down to the hour so the snapshot date is stable.
const endMs = Math.floor(end.getTime() / 3_600_000) * 3_600_000;
const start = new Date(endMs - days * DAY_MS);

// Split [start, end) on calendar month boundaries (UTC).
function monthChunks(fromMs, toMs) {
  const chunks = [];
  let cur = new Date(fromMs);
  while (cur.getTime() < toMs) {
    const y = cur.getUTCFullYear();
    const m = cur.getUTCMonth();
    const next = Date.UTC(y, m + 1, 1);
    const chunkEnd = Math.min(next, toMs);
    chunks.push({
      month: `${y}-${String(m + 1).padStart(2, '0')}`,
      startMs: cur.getTime(),
      endMs: chunkEnd,
    });
    cur = new Date(chunkEnd);
  }
  return chunks;
}

function iso(ms) {
  return new Date(ms).toISOString().replace('.000Z', 'Z');
}

// USGS puts the preferred id first in "ids", but the list is often padded with
// commas, for example ",us7000tuuw,".
function eventId(p) {
  if (p.ids) {
    const first = String(p.ids).split(',').find((s) => s.trim());
    if (first) return first.trim();
  }
  return `${p.net || 'us'}${p.code || ''}`;
}

// Compact row: [lat, lon, depthKm, mag, timeSec, id, place]
function compact(feature) {
  const p = feature.properties;
  const [lon, lat, depth] = feature.geometry.coordinates;
  return [
    Math.round(lat * 1000) / 1000,
    Math.round(lon * 1000) / 1000,
    Math.round(depth * 10) / 10,
    p.mag === null ? 0 : Math.round(p.mag * 100) / 100,
    Math.floor(p.time / 1000),
    eventId(p),
    p.place || 'Unknown location',
  ];
}

async function fetchChunk(chunk, attempt = 1) {
  const url = `${API}?format=geojson&orderby=time&starttime=${iso(chunk.startMs)}&endtime=${iso(chunk.endMs)}`;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'earthquake-globe-snapshot-builder' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    return json.features.map(compact);
  } catch (err) {
    if (attempt < 3) {
      await new Promise((r) => setTimeout(r, 1000 * attempt));
      return fetchChunk(chunk, attempt + 1);
    }
    throw new Error(`USGS request failed for ${chunk.month}: ${err.message}`);
  }
}

async function main() {
  await rm(MONTHS_DIR, { recursive: true, force: true });
  await mkdir(MONTHS_DIR, { recursive: true });

  const chunks = monthChunks(start.getTime(), endMs);
  console.log(`Snapshot window: ${iso(start.getTime())} -> ${iso(endMs)} (${chunks.length} monthly requests)`);

  let total = 0;
  let maxMag = 0;
  const months = [];
  for (let i = 0; i < chunks.length; i += 2) {
    const batch = chunks.slice(i, i + 2);
    const results = await Promise.all(batch.map((c) => fetchChunk(c)));
    for (let j = 0; j < batch.length; j++) {
      const chunk = batch[j];
      const events = results[j];
      const file = `${chunk.month}.json`;
      // One event per line keeps the files diff-friendly.
      const body = `{"month":"${chunk.month}","start":${chunk.startMs / 1000},"end":${chunk.endMs / 1000},"events":[\n${events.map((e) => JSON.stringify(e)).join(',\n')}\n]}\n`;
      await writeFile(path.join(MONTHS_DIR, file), body);
      total += events.length;
      for (const e of events) if (e[3] > maxMag) maxMag = e[3];
      months.push({
        month: chunk.month,
        file: `months/${file}`,
        start: iso(chunk.startMs),
        end: iso(chunk.endMs),
        count: events.length,
      });
      console.log(`  ${chunk.month}: ${events.length} events`);
    }
  }

  const manifest = {
    source: 'USGS Earthquake Catalog (FDSN event service)',
    sourceUrl: API,
    license: 'USGS data is public domain (https://www.usgs.gov/information-policies-and-instructions/copyrights-and-credits)',
    generated: iso(endMs),
    start: iso(start.getTime()),
    end: iso(endMs),
    windowDays: days,
    count: total,
    maxMagnitude: maxMag,
    format: 'events: [latitude, longitude, depthKm, magnitude, timeSec, usgsId, place]',
    months,
  };
  await writeFile(path.join(DATA_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Done: ${total} events, largest M${maxMag}.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
