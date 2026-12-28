import * as THREE from 'three';

// Deterministic pseudo-random helper for consistent, artifact-free procedural textures
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Smooth 1D value noise with wrapping for seamless longitude tiling
function createPeriodicNoise1D(size: number, seed: number): (t: number) => number {
  const rand = mulberry32(seed);
  const table = new Float32Array(size);
  for (let i = 0; i < size; i++) {
    table[i] = rand();
  }
  return (t: number) => {
    const x = (((t % 1) + 1) % 1) * size;
    const i0 = Math.floor(x) % size;
    const i1 = (i0 + 1) % size;
    const f = x - Math.floor(x);
    const u = f * f * (3 - 2 * f);
    return table[i0] * (1 - u) + table[i1] * u;
  };
}

function lerpColor(
  c1: [number, number, number],
  c2: [number, number, number],
  t: number,
): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  return [
    c1[0] + (c2[0] - c1[0]) * k,
    c1[1] + (c2[1] - c1[1]) * k,
    c1[2] + (c2[2] - c1[2]) * k,
  ];
}

function samplePalette(
  stops: Array<{ at: number; color: [number, number, number] }>,
  t: number,
): [number, number, number] {
  const k = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (k >= a.at && k <= b.at) {
      const local = (k - a.at) / Math.max(0.0001, b.at - a.at);
      return lerpColor(a.color, b.color, local);
    }
  }
  return stops[stops.length - 1].color;
}

/**
 * Generates a high-resolution 2048x1024 Saturn-like atmospheric band texture
 * matching the muted champagne, warm taupe, cocoa, and ash-gray palette of the reference image.
 */
export function createPlanetTexture(anisotropy: number): THREE.CanvasTexture {
  const width = 1024;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  const data = img.data;

  // Color stops from North Pole (0.0) to South Pole (1.0)
  const bandStops: Array<{ at: number; color: [number, number, number] }> = [
    { at: 0.0, color: [104, 98, 92] },   // dusty cool polar ash
    { at: 0.08, color: [128, 118, 108] },
    { at: 0.16, color: [152, 134, 118] },
    { at: 0.22, color: [124, 104, 90] }, // upper taupe belt
    { at: 0.29, color: [188, 166, 144] }, // bright champagne zone
    { at: 0.35, color: [162, 136, 114] },
    { at: 0.42, color: [128, 101, 82] },  // mid cocoa jet
    { at: 0.48, color: [168, 142, 118] },
    { at: 0.54, color: [204, 180, 154] }, // luminous equatorial band
    { at: 0.60, color: [158, 128, 104] }, // caramel belt
    { at: 0.67, color: [118, 92, 74] },   // deeper umber belt
    { at: 0.74, color: [174, 150, 128] }, // soft sand zone
    { at: 0.81, color: [132, 112, 97] },
    { at: 0.89, color: [110, 96, 86] },
    { at: 1.0, color: [88, 82, 78] },     // soft south pole
  ];

  // Layered periodic wave noises for horizontal cloud turbulence
  const wave1 = createPeriodicNoise1D(16, 101);
  const wave2 = createPeriodicNoise1D(32, 203);
  const wave3 = createPeriodicNoise1D(64, 307);
  const wave4 = createPeriodicNoise1D(128, 409);

  // Subtle zonal streak offsets per row
  const rand = mulberry32(777);
  const rowShift = new Float32Array(height);
  const rowTint = new Float32Array(height);
  const rowFine = new Float32Array(height);
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    rowShift[y] =
      Math.sin(v * 38) * 0.011 +
      Math.sin(v * 97 + 1.3) * 0.005 +
      (rand() - 0.5) * 0.004;
    rowTint[y] =
      Math.sin(v * 52) * 0.045 +
      Math.sin(v * 140 + 0.7) * 0.025 +
      Math.cos(v * 260) * 0.012;
    rowFine[y] = (rand() - 0.5) * 0.035;
  }

  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    const poleMask = Math.sin(v * Math.PI); // 0 at poles, 1 at equator

    for (let x = 0; x < width; x++) {
      const u = x / width;

      // Subtle wavy latitude distortion (stronger near equator)
      const w =
        (wave1(u + v * 1.9) - 0.5) * 0.018 +
        (wave2(u * 2.0 - v * 3.1) - 0.5) * 0.009 +
        (wave3(u * 4.0 + v * 6.5) - 0.5) * 0.0045;
      const warpedV = v + w * (0.35 + 0.65 * poleMask) + rowShift[y];

      const base = samplePalette(bandStops, warpedV);

      // Elongated silky cirrus wisps along longitude
      const streak =
        (wave2(u * 1.0 + Math.sin(v * 40) * 0.2) - 0.5) * 14 +
        (wave3(u * 3.0 + v * 14.0) - 0.5) * 9 +
        (wave4(u * 7.0 - v * 28.0) - 0.5) * 5;

      const micro = rowTint[y] * 140 + rowFine[y] * 60;

      // Soft warm caramel undertone variation along longitude
      const warmMod = (wave1(u + 0.37) - 0.5) * 10;

      const idx = (y * width + x) * 4;
      data[idx] = Math.max(0, Math.min(255, base[0] + streak + micro + warmMod));
      data[idx + 1] = Math.max(
        0,
        Math.min(255, base[1] + streak * 0.9 + micro * 0.88 + warmMod * 0.4),
      );
      data[idx + 2] = Math.max(
        0,
        Math.min(255, base[2] + streak * 0.8 + micro * 0.78 - warmMod * 0.25),
      );
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);

  // Add subtle soft horizontal atmospheric storms/ovals
  for (let i = 0; i < 18; i++) {
    const cx = rand() * width;
    const cy = height * (0.22 + rand() * 0.56);
    const rx = 28 + rand() * 88;
    const ry = 3.5 + rand() * 9.5;
    const bright = rand() > 0.45;
    const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, rx);
    if (bright) {
      grad.addColorStop(0, 'rgba(232, 214, 192, 0.14)');
      grad.addColorStop(1, 'rgba(232, 214, 192, 0.0)');
    } else {
      grad.addColorStop(0, 'rgba(92, 68, 52, 0.14)');
      grad.addColorStop(1, 'rgba(92, 68, 52, 0.0)');
    }
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a delicate semi-transparent upper haze/cirrus texture for parallax atmospheric drift.
 */
export function createPlanetHazeTexture(anisotropy: number): THREE.CanvasTexture {
  const width = 512;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const rand = mulberry32(991);

  ctx.clearRect(0, 0, width, height);
  for (let i = 0; i < 65; i++) {
    const y = rand() * height;
    const h = 1.5 + rand() * 8;
    const alpha = 0.03 + rand() * 0.08;
    const isWarm = rand() > 0.35;
    ctx.fillStyle = isWarm
      ? `rgba(228, 210, 188, ${alpha})`
      : `rgba(140, 118, 100, ${alpha})`;
    const x = rand() * width;
    const w = 120 + rand() * 320;
    ctx.beginPath();
    ctx.ellipse(x, y, w * 0.5, h, 0, 0, Math.PI * 2);
    ctx.fill();
    // Wrap horizontally
    if (x + w * 0.5 > width) {
      ctx.beginPath();
      ctx.ellipse(x - width, y, w * 0.5, h, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    if (x - w * 0.5 < 0) {
      ctx.beginPath();
      ctx.ellipse(x + width, y, w * 0.5, h, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates an ultra-detailed 2048x32 radial ring texture (U = radial distance from inner to outer edge).
 * Carefully modeled after the golden-amber inner bands, dark Cassini division, champagne ivory outer bands,
 * and delicate sparkling ringlets of the reference artwork.
 */
export function createRingTexture(anisotropy: number): THREE.CanvasTexture {
  const width = 2048;
  const height = 32;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const rand = mulberry32(2027);

  // Fine high-frequency ringlet modulation table
  const fine1 = new Float32Array(width);
  const fine2 = new Float32Array(width);
  for (let i = 0; i < width; i++) {
    const r = i / (width - 1);
    fine1[i] =
      Math.sin(r * 240) * 0.28 +
      Math.sin(r * 610 + 0.9) * 0.18 +
      Math.sin(r * 1350 + 2.1) * 0.12 +
      Math.sin(r * 2900) * 0.08;
    fine2[i] = (rand() - 0.5) * 0.26;
  }

  // Palette colors matching the attached Saturn image
  const cDarkDust: [number, number, number] = [94, 72, 54];
  const cAmber: [number, number, number] = [184, 144, 102];
  const cWarmGold: [number, number, number] = [212, 180, 144];
  const cCream: [number, number, number] = [228, 214, 194];
  const cIvory: [number, number, number] = [242, 232, 218];
  const cTaupe: [number, number, number] = [148, 126, 106];

  for (let x = 0; x < width; x++) {
    const r = x / (width - 1);

    let alpha = 0;
    let color: [number, number, number] = cTaupe;

    if (r < 0.03) {
      // Soft feather in
      alpha = (r / 0.03) * 0.16;
      color = cDarkDust;
    } else if (r < 0.19) {
      // Inner C-ring: delicate translucent warm amber/bronze haze
      const t = (r - 0.03) / 0.16;
      alpha = 0.14 + t * 0.34 + fine1[x] * 0.09 + fine2[x] * 0.06;
      color = lerpColor(cDarkDust, cAmber, Math.pow(t, 0.85));
    } else if (r < 0.44) {
      // Inner B-ring: rich warm golden-caramel dense ringlets
      const t = (r - 0.19) / 0.25;
      const bandBoost =
        Math.sin(t * Math.PI * 5.0) * 0.12 +
        Math.cos(t * Math.PI * 13.0) * 0.07;
      alpha = 0.62 + t * 0.26 + bandBoost + fine1[x] * 0.14 + fine2[x] * 0.08;
      color = lerpColor(cAmber, cWarmGold, Math.sin(t * Math.PI) * 0.7 + t * 0.3);
      if (fine1[x] > 0.28) {
        color = lerpColor(color, cCream, 0.38);
      }
      // Narrow crisp dark micro-gap inside B-ring
      if (Math.abs(r - 0.31) < 0.008) {
        alpha *= 0.22;
      }
    } else if (r < 0.515) {
      // Dramatic dark Cassini Division with whisper-thin faint ringlets
      const t = (r - 0.44) / 0.075;
      const edgeFade = Math.min(t * 7.0, (1 - t) * 7.0, 1);
      alpha = (0.04 + Math.max(0, Math.sin(r * 920)) * 0.09) * edgeFade + (1 - edgeFade) * 0.55;
      color = lerpColor(cTaupe, cDarkDust, edgeFade);
    } else if (r < 0.79) {
      // Grand shimmering champagne-ivory A-ring
      const t = (r - 0.515) / 0.275;
      const ridge =
        Math.sin(t * Math.PI * 6.5) * 0.1 +
        Math.sin(t * Math.PI * 19.0 + 0.6) * 0.07;
      alpha = 0.68 + ridge + fine1[x] * 0.15 + fine2[x] * 0.08;
      color = lerpColor(cWarmGold, cIvory, 0.35 + Math.sin(t * Math.PI * 2.1) * 0.35 + 0.2);
      if (t > 0.48 && t < 0.54) {
        // Subtle mid taupe groove
        alpha *= 0.52;
        color = lerpColor(color, cTaupe, 0.5);
      }
      // Sharp Encke-like dark division
      if (Math.abs(r - 0.72) < 0.011) {
        alpha *= 0.14;
      }
    } else if (r < 0.855) {
      // Crisp outer dark lane with faint dust
      const t = (r - 0.79) / 0.065;
      alpha = 0.08 + Math.sin(r * 740) * 0.04;
      color = lerpColor(cTaupe, cCream, t * 0.4);
    } else if (r < 0.945) {
      // Outer bright delicate ribbons (F-ring cluster)
      const t = (r - 0.855) / 0.09;
      const ribbon =
        Math.exp(-Math.pow((t - 0.28) / 0.12, 2)) * 0.62 +
        Math.exp(-Math.pow((t - 0.72) / 0.14, 2)) * 0.46;
      alpha = ribbon + fine1[x] * 0.11 + fine2[x] * 0.05;
      color = lerpColor(cCream, cIvory, 0.55);
    } else {
      // Delicate gossamer outer fade
      const t = (r - 0.945) / 0.055;
      alpha = Math.pow(1 - t, 2.0) * 0.22;
      color = cTaupe;
    }

    // Add gentle micro-brightness variation aligned with fine bands
    const lumShift = 0.92 + fine1[x] * 0.18 + fine2[x] * 0.09;
    const clampedAlpha = Math.max(0, Math.min(1, alpha));
    const R = Math.max(0, Math.min(255, Math.round(color[0] * lumShift)));
    const G = Math.max(0, Math.min(255, Math.round(color[1] * lumShift)));
    const B = Math.max(0, Math.min(255, Math.round(color[2] * lumShift)));
    const A = Math.round(clampedAlpha * 255);

    for (let y = 0; y < height; y++) {
      const idx = (y * width + x) * 4;
      data[idx] = R;
      data[idx + 1] = G;
      data[idx + 2] = B;
      data[idx + 3] = A;
    }
  }

  ctx.putImageData(img, 0, 0);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a crisp radial density lookup array matching the ring texture
 * so glittering ice particles and boulders concentrate in the real bright bands
 * and leave the Cassini gap naturally sparse.
 */
export function sampleRingDensity(rNorm: number): number {
  if (rNorm < 0.03 || rNorm > 0.98) return 0;
  if (rNorm < 0.19) return 0.22;
  if (rNorm < 0.44) {
    if (Math.abs(rNorm - 0.31) < 0.01) return 0.08;
    return 0.85;
  }
  if (rNorm < 0.515) return 0.05; // Cassini division
  if (rNorm < 0.79) {
    if (Math.abs(rNorm - 0.72) < 0.013) return 0.06; // Encke gap
    return 0.95;
  }
  if (rNorm < 0.855) return 0.08;
  if (rNorm < 0.945) return 0.58;
  return 0.14;
}

/**
 * Generates a soft warm glow texture for the upper-right distant sun source and lens bloom.
 */
export function createSunGlowTexture(): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    0,
    size / 2,
    size / 2,
    size / 2,
  );
  grad.addColorStop(0.0, 'rgba(255, 246, 228, 0.95)');
  grad.addColorStop(0.08, 'rgba(245, 226, 198, 0.65)');
  grad.addColorStop(0.24, 'rgba(218, 192, 160, 0.24)');
  grad.addColorStop(0.55, 'rgba(155, 130, 102, 0.06)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Generates a soft diamond-like glint sprite for sparkling ice dust particles in the rings.
 */
export function createParticleSpriteTexture(): THREE.CanvasTexture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 252, 246, 1.0)');
  grad.addColorStop(0.22, 'rgba(244, 232, 212, 0.85)');
  grad.addColorStop(0.55, 'rgba(214, 194, 168, 0.22)');
  grad.addColorStop(1.0, 'rgba(200, 178, 152, 0.0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}
