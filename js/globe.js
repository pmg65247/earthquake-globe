// The Three.js scene: dark Earth, atmosphere, stars and 140k glowing quakes.

import * as THREE from 'three';
import { OrbitControls } from '../vendor/OrbitControls.js';
import { rampColor, legendFor } from './colors.js';

const DEG = Math.PI / 180;
const QUAKE_RADIUS = 1.0035;
const DEFAULT_CAMERA = new THREE.Vector3(0.0, 0.8, 3.85);
const DEFAULT_SPIN_Y = 2.78; // about 110 degree E faces the camera at start (Indonesia, Japan)

const QUAKE_VERTEX = /* glsl */ `
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aTime;
  attribute float aMag;
  uniform float uProgress;
  uniform float uMinMag;
  uniform float uPxPerWorld;
  uniform float uDay;
  uniform float uMaxPoint;
  varying vec3 vColor;
  varying float vFlash;
  varying float vBright;
  void main() {
    if (aMag < uMinMag || aTime > uProgress) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      gl_PointSize = 0.0;
      vColor = vec3(0.0);
      vFlash = 0.0;
      vBright = 0.0;
      return;
    }
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    float age = uProgress - aTime;
    vFlash = exp(-age / (uDay * 6.0));              // fades over about 6 days
    float grow = 0.4 + 0.6 * smoothstep(0.0, uDay * 2.0, age); // pops in over 2 days
    gl_PointSize = min(aSize * uPxPerWorld * (1.0 + 1.1 * vFlash) * grow, uMaxPoint);
    vColor = aColor;
    // Small quakes stay faint, large ones glow at full strength.
    vBright = 0.38 + 0.62 * smoothstep(0.003, 0.07, aSize);
  }
`;

const QUAKE_FRAGMENT = /* glsl */ `
  varying vec3 vColor;
  varying float vFlash;
  varying float vBright;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r = length(p);
    if (r > 1.0) discard;
    float core = smoothstep(0.92, 0.42, r);
    float halo = exp(-r * r * 5.0) * 0.34 * smoothstep(1.0, 0.05, r);
    vec3 col = mix(vColor, vec3(1.0), clamp(core * core * 0.35 + vFlash * 0.3, 0.0, 1.0));
    float a = clamp(core * 0.82 + halo, 0.0, 1.0) * vBright * (0.9 + 0.6 * vFlash);
    gl_FragColor = vec4(col, clamp(a, 0.0, 0.92));
  }
`;

const GLOW_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const GLOW_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uPower;
  uniform float uStrength;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float rim = 1.0 - clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
    float a = pow(rim, uPower) * uStrength;
    gl_FragColor = vec4(uColor, a);
  }
`;

export class EarthquakeGlobe {
  constructor(canvas) {
    this.canvas = canvas;
    this.events = [];
    this.minMag = 0;
    this.progress = 0;
    this.colorMode = 'depth';
    this.autoSpin = true;
    this.hoverIndex = -1;
    this._pointer = { x: 0, y: 0 };
    this._viewTween = null;
    this._tmpVec = new THREE.Vector3();
    this._rect = { width: 1, height: 1 };

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setClearColor(0x04060c, 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(36, 1, 0.05, 400);
    this.camera.position.copy(DEFAULT_CAMERA);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.065;
    this.controls.enablePan = false;
    this.controls.rotateSpeed = 0.55;
    this.controls.zoomSpeed = 0.7;
    this.controls.minDistance = 1.5;
    this.controls.maxDistance = 6.5;
    this.controls.minPolarAngle = 0.18;
    this.controls.maxPolarAngle = Math.PI - 0.18;
    this.controls.target.set(0, 0, 0);

    // Tilted, spinning group that holds the Earth and the quakes.
    this.tiltGroup = new THREE.Group();
    this.tiltGroup.rotation.z = -23.44 * DEG;
    this.spinGroup = new THREE.Group();
    this.spinGroup.rotation.y = DEFAULT_SPIN_Y;
    this.tiltGroup.add(this.spinGroup);
    this.scene.add(this.tiltGroup);

    this._buildLights();
    this._buildEarth();
    this._buildAtmosphere();
    this._buildStars();
    this._buildQuakes();

    this._onResize = this.resize.bind(this);
    window.addEventListener('resize', this._onResize);
    this.resize();
  }

  _buildLights() {
    this.scene.add(new THREE.HemisphereLight(0xb4ccff, 0x0d1322, 1.15));
    const sun = new THREE.DirectionalLight(0xfff0dc, 2.4);
    sun.position.set(2.4, 1.5, 2.6);
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0x3f62d8, 0.75);
    fill.position.set(-2.5, -1.2, -1.8);
    this.scene.add(fill);
  }

  async _buildEarth() {
    const loader = new THREE.TextureLoader();
    const [map, bumpMap] = await Promise.all([
      loader.loadAsync('./vendor/earth-dark.jpg'),
      loader.loadAsync('./vendor/earth-topology.png'),
    ]);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    const material = new THREE.MeshStandardMaterial({
      map,
      bumpMap,
      bumpScale: 0.3,
      roughness: 0.8,
      metalness: 0.15,
      color: 0xf2f5fc,
    });
    this.earth = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), material);
    this.spinGroup.add(this.earth);
    this.earthReady = true;
  }

  _buildAtmosphere() {
    const makeGlow = (radius, color, power, strength) =>
      new THREE.Mesh(
        new THREE.SphereGeometry(radius, 64, 48),
        new THREE.ShaderMaterial({
          vertexShader: GLOW_VERTEX,
          fragmentShader: GLOW_FRAGMENT,
          uniforms: {
            uColor: { value: new THREE.Color(color) },
            uPower: { value: power },
            uStrength: { value: strength },
          },
          transparent: true,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        })
      );
    // Inner rim on the surface edge, plus a soft, wider halo.
    this.scene.add(makeGlow(1.012, 0x4f86ff, 3.4, 0.9));
    this.scene.add(makeGlow(1.13, 0x2f5cff, 4.0, 0.3));
  }

  _buildStars() {
    const make = (count, radiusMin, radiusMax, size, color, opacity) => {
      const pos = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const u = Math.random() * 2 - 1;
        const a = Math.random() * Math.PI * 2;
        const s = Math.sqrt(1 - u * u);
        const r = radiusMin + Math.random() * (radiusMax - radiusMin);
        pos[i * 3] = Math.cos(a) * s * r;
        pos[i * 3 + 1] = u * r;
        pos[i * 3 + 2] = Math.sin(a) * s * r;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      return new THREE.Points(
        geo,
        new THREE.PointsMaterial({
          color,
          size,
          sizeAttenuation: true,
          transparent: true,
          opacity,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        })
      );
    };
    this.stars = new THREE.Group();
    this.stars.add(make(2200, 55, 95, 0.115, 0xa9c0ff, 0.62));
    this.stars.add(make(260, 55, 95, 0.24, 0xf2f6ff, 0.85));
    this.scene.add(this.stars);
  }

  _buildQuakes() {
    const gl = this.renderer.getContext();
    const maxPoint = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] || 256;
    this.material = new THREE.ShaderMaterial({
      vertexShader: QUAKE_VERTEX,
      fragmentShader: QUAKE_FRAGMENT,
      uniforms: {
        uProgress: { value: 0 },
        uMinMag: { value: 0 },
        uPxPerWorld: { value: 600 },
        uDay: { value: 1 / 365 },
        uMaxPoint: { value: Math.min(maxPoint, 256) },
      },
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthTest: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(new THREE.BufferGeometry(), this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    this.points.visible = false;
    this.spinGroup.add(this.points);
  }

  /** Build GPU buffers for a new event list. */
  setData(events, windowStart, windowEnd) {
    this.events = events;
    this.windowStart = windowStart;
    this.windowEnd = windowEnd;
    const n = events.length;
    const pos = new Float32Array(n * 3);
    const colorDepth = new Float32Array(n * 3);
    const colorMag = new Float32Array(n * 3);
    const size = new Float32Array(n);
    const time = new Float32Array(n);
    const mag = new Float32Array(n);
    const span = Math.max(1, windowEnd - windowStart);

    for (let i = 0; i < n; i++) {
      const e = events[i];
      const phi = (90 - e.lat) * DEG;
      const theta = (e.lon + 180) * DEG;
      const sp = Math.sin(phi);
      pos[i * 3] = -QUAKE_RADIUS * sp * Math.cos(theta);
      pos[i * 3 + 1] = QUAKE_RADIUS * Math.cos(phi);
      pos[i * 3 + 2] = QUAKE_RADIUS * sp * Math.sin(theta);

      // Circle diameter in world units, exponential in magnitude.
      const m = Math.min(Math.max(e.mag, -1), 9.5);
      size[i] = Math.min(0.13, Math.max(0.0032, 0.0105 * Math.exp(0.5 * (m - 2.5))));
      time[i] = Math.min(1, Math.max(0, (e.t - windowStart) / span));
      mag[i] = e.mag;
      rampColor('depth', e.depth, colorDepth, i * 3);
      rampColor('magnitude', e.mag, colorMag, i * 3);
    }

    const old = this.points.geometry;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aColor', new THREE.BufferAttribute(this.colorMode === 'depth' ? colorDepth : colorMag, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geo.setAttribute('aTime', new THREE.BufferAttribute(time, 1));
    geo.setAttribute('aMag', new THREE.BufferAttribute(mag, 1));
    this.points.geometry = geo;
    if (old) old.dispose();

    this.buffers = { pos, colorDepth, colorMag, size, time, mag };
    this.points.visible = n > 0;
    this.hoverIndex = -1;
    this.legend = legendFor(this.colorMode);
    return this.legend;
  }

  setColorMode(mode) {
    this.colorMode = mode;
    if (!this.buffers) return legendFor(mode);
    const attr = this.points.geometry.getAttribute('aColor');
    attr.array = mode === 'depth' ? this.buffers.colorDepth : this.buffers.colorMag;
    attr.needsUpdate = true;
    this.legend = legendFor(mode);
    return this.legend;
  }

  setFilter(minMag) {
    // -1 means "all magnitudes", including rare negative-magnitude events.
    this.minMag = minMag <= -1 ? -99 : minMag;
    this.material.uniforms.uMinMag.value = this.minMag;
  }

  setProgress(p) {
    this.progress = p;
    this.material.uniforms.uProgress.value = p;
  }

  setHover(index) {
    this.hoverIndex = index;
  }

  resetView() {
    this._viewTween = {
      t: 0,
      duration: 0.8,
      fromPos: this.camera.position.clone(),
      toPos: DEFAULT_CAMERA.clone(),
      fromTarget: this.controls.target.clone(),
      toTarget: new THREE.Vector3(0, 0, 0),
    };
  }

  resize() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** CSS-pixel size of the canvas. */
  viewport() {
    return { width: window.innerWidth, height: window.innerHeight };
  }

  update(dt, dragging) {
    // Slow spin around the tilted axis.
    if (this.autoSpin && !dragging && this.hoverIndex === -1) {
      this.spinGroup.rotation.y += dt * 0.055;
    }
    this.stars.rotation.y += dt * 0.0025;

    if (this._viewTween) {
      const tw = this._viewTween;
      tw.t += dt;
      const k = Math.min(1, tw.t / tw.duration);
      const e = 1 - Math.pow(1 - k, 3);
      this.camera.position.lerpVectors(tw.fromPos, tw.toPos, e);
      this.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, e);
      if (k >= 1) this._viewTween = null;
    }

    this.controls.update();
    this.scene.updateMatrixWorld();

    // Point size scale: pixels per world unit at the centre of the globe.
    const size = this.renderer.getDrawingBufferSize(this._tmpSize || (this._tmpSize = new THREE.Vector2()));
    const dist = this.camera.position.length();
    const pxPerWorld = size.y / (2 * Math.tan((this.camera.fov * DEG) / 2) * dist);
    this.material.uniforms.uPxPerWorld.value = pxPerWorld;

    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Find the quake under a screen position (CSS pixels).
   * Returns { index, event, x, y } or null.
   */
  pick(clientX, clientY) {
    if (!this.buffers || !this.events.length) return null;
    const { width, height } = this.viewport();
    if (clientX < 0 || clientY < 0 || clientX > width || clientY > height) return null;

    const m = this._pickMatrix || (this._pickMatrix = new THREE.Matrix4());
    m.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    m.multiply(this.spinGroup.matrixWorld);
    const e = m.elements;
    const w = this.spinGroup.matrixWorld.elements;
    const cam = this.camera.position;
    const { pos, mag, size, time } = this.buffers;
    const pxPerWorld = this.material.uniforms.uPxPerWorld.value;
    const dpr = this.renderer.getPixelRatio();
    const progress = this.progress;
    const minMag = this.minMag;

    let best = -1;
    let bestScore = 1;
    let bestX = 0;
    let bestY = 0;

    for (let i = 0; i < this.events.length; i++) {
      if (mag[i] < minMag || time[i] > progress) continue;
      const x = pos[i * 3];
      const y = pos[i * 3 + 1];
      const z = pos[i * 3 + 2];
      const cw = e[3] * x + e[7] * y + e[11] * z + e[15];
      if (cw <= 0) continue;
      const nx = (e[0] * x + e[4] * y + e[8] * z + e[12]) / cw;
      const ny = (e[1] * x + e[5] * y + e[9] * z + e[13]) / cw;
      if (nx < -1.05 || nx > 1.05 || ny < -1.05 || ny > 1.05) continue;

      // Hide quakes on the far side of the globe.
      const wx = w[0] * x + w[4] * y + w[8] * z + w[12];
      const wy = w[1] * x + w[5] * y + w[9] * z + w[13];
      const wz = w[2] * x + w[6] * y + w[10] * z + w[14];
      if (wx * (cam.x - wx) + wy * (cam.y - wy) + wz * (cam.z - wz) <= 0.004) continue;
      const sx = (nx * 0.5 + 0.5) * width;
      const sy = (-ny * 0.5 + 0.5) * height;
      const dx = sx - clientX;
      const dy = sy - clientY;
      const radius = Math.max(9, (size[i] * pxPerWorld) / dpr * 0.5);
      if (Math.abs(dx) > radius || Math.abs(dy) > radius) continue;
      const d2 = dx * dx + dy * dy;
      if (d2 > radius * radius) continue;
      // Bigger quakes win close calls: they cover more of the screen.
      const sn = Math.min(1, Math.max(0, (size[i] - 0.003) / 0.067));
      const score = (Math.sqrt(d2) / radius) * (1 - 0.4 * sn);
      if (score < bestScore) {
        bestScore = score;
        best = i;
        bestX = sx;
        bestY = sy;
      }
    }
    if (best === -1) return null;
    return { index: best, event: this.events[best], x: bestX, y: bestY };
  }
}
