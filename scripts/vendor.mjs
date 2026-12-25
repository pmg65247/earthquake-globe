#!/usr/bin/env node
// Copies the vendor files the site needs into vendor/:
//   - Three.js and OrbitControls from node_modules (run "npm install" first)
//   - Earth texture and elevation map from the three-globe package (MIT)
//
// Usage: node scripts/vendor.mjs   (or: npm run vendor)

import { copyFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = path.join(ROOT, 'vendor');
const THREE_GLOBE_VERSION = '2.45.7';

const copies = [
  ['node_modules/three/build/three.module.min.js', 'three.module.min.js'],
  ['node_modules/three/examples/jsm/controls/OrbitControls.js', 'OrbitControls.js'],
];

const downloads = [
  [`https://unpkg.com/three-globe@${THREE_GLOBE_VERSION}/example/img/earth-dark.jpg`, 'earth-dark.jpg'],
  [`https://unpkg.com/three-globe@${THREE_GLOBE_VERSION}/example/img/earth-topology.png`, 'earth-topology.png'],
];

await mkdir(VENDOR, { recursive: true });

for (const [from, to] of copies) {
  await copyFile(path.join(ROOT, from), path.join(VENDOR, to));
  console.log(`copied   ${to}`);
}

for (const [url, to] of downloads) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${url}: HTTP ${res.status}`);
  const bytes = Buffer.from(await res.arrayBuffer());
  await writeFile(path.join(VENDOR, to), bytes);
  console.log(`downloaded ${to} (${bytes.length} bytes)`);
}

console.log('vendor/ is ready.');
