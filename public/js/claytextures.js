// EARTH DOMINION — 절차적 클레이 텍스처 (점토 요철 노멀 / 점토 얼룩 알베도)
import * as THREE from 'three';
import { makeNoise, mulberry32 } from './noise.js';

function heightToNormalTexture(H, size, strength, { wrap = true, aniso = 4 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const at = (x, y) => {
    if (wrap) return H[((y + size) % size) * size + ((x + size) % size)];
    return H[Math.max(0, Math.min(size - 1, y)) * size + Math.max(0, Math.min(size - 1, x))];
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
      const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
      let nx = -dx, ny = dy, nz = 1;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv; ny *= inv; nz *= inv;
      const i = (y * size + x) * 4;
      img.data[i] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[i + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[i + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = aniso;
  return tex;
}

// 손으로 빚은 점토 표면: 굵은 이랑 + 손바닥 누른 자국 + 미세 결
export function makeSculptNormalTexture(size = 512, seed = 4242, aniso = 4) {
  const H = new Float32Array(size * size);
  const n1 = makeNoise(seed), n2 = makeNoise(seed + 17), n3 = makeNoise(seed + 43);
  const rnd = mulberry32(seed + 7);
  // 손자국(타원형 눌림) 몇 개
  const dents = [];
  for (let i = 0; i < 9; i++) dents.push({ x: rnd(), y: rnd(), rx: 0.05 + rnd() * 0.10, ry: 0.03 + rnd() * 0.06, rot: rnd() * Math.PI, d: 0.55 + rnd() * 0.6 });
  // 손바닥 쓸어내린 이랑 방향
  const sweeps = [];
  for (let i = 0; i < 4; i++) sweeps.push({ ang: rnd() * Math.PI, freq: 6 + rnd() * 7, wob: 0.6 + rnd() * 0.8, ph: rnd() * 6.28, amp: 0.35 + rnd() * 0.4 });
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // 타일 경계를 위해 원형 좌표(2개씩 격자)의 fbm 사용
      const a = (u * 2 * Math.PI), b = (v * 2 * Math.PI);
      const cx = Math.cos(a) * 1.2, sx = Math.sin(a) * 1.2, cy = Math.cos(b) * 1.2, sy = Math.sin(b) * 1.2;
      let h = 0.5;
      h += 0.30 * n1.fbm(cx * 1.6 + 5, cy * 1.6 + 9, 4);
      h += 0.18 * n2.ridged(cx * 2.3 + cy * 0.7, cy * 2.3 - cx * 0.7, 3) - 0.06;
      h += 0.07 * n3.fbm(cx * 9, cy * 9, 2);
      // 이랑
      for (const s of sweeps) {
        const along = u * Math.cos(s.ang) + v * Math.sin(s.ang);
        const across = -u * Math.sin(s.ang) + v * Math.cos(s.ang);
        const wob = n2.n2(across * 3.1 * Math.PI + s.ph, s.ph);
        h += 0.07 * s.amp * Math.sin(along * s.freq * 2 * Math.PI + wob * 2.2);
      }
      // 손자국
      for (const d of dents) {
        let dx = u - d.x, dy = v - d.y;
        if (dx > 0.5) dx -= 1; if (dx < -0.5) dx += 1;
        if (dy > 0.5) dy -= 1; if (dy < -0.5) dy += 1;
        const cr = Math.cos(d.rot), sr = Math.sin(d.rot);
        const px = dx * cr + dy * sr, py = -dx * sr + dy * cr;
        const q = (px / d.rx) ** 2 + (py / d.ry) ** 2;
        if (q < 4) h -= 0.30 * d.d * Math.exp(-q * 1.6) * (1 + 0.3 * Math.sin(Math.atan2(py / d.ry, px / d.rx) * 3));
      }
      H[y * size + x] = h;
    }
  }
  return heightToNormalTexture(H, size, 5.2, { aniso });
}

// 점토 알베도 얼룩(곱셈용): 밝은 회색~흰색 사이의 부드러운 반죽 얼룩
export function makeMottleTexture(size = 256, seed = 77, aniso = 4) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const n = makeNoise(seed), n2 = makeNoise(seed + 31);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const a = u * 2 * Math.PI, b = v * 2 * Math.PI;
      const cx = Math.cos(a), sx = Math.sin(a), cy = Math.cos(b), sy = Math.sin(b);
      const f = n.fbm(cx * 2.2 + 3, cy * 2.2 + 7, 4);
      const g = n2.fbm(cx * 6.5, cy * 6.5, 3);
      const base = 0.90 + 0.16 * f + 0.05 * g;
      const warm = 0.03 * f;
      const i = (y * size + x) * 4;
      img.data[i] = Math.max(0, Math.min(255, Math.round(255 * (base + warm))));
      img.data[i + 1] = Math.max(0, Math.min(255, Math.round(255 * base)));
      img.data[i + 2] = Math.max(0, Math.min(255, Math.round(255 * (base - warm * 0.8))));
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = aniso;
  return tex;
}
