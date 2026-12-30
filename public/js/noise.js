// EARTH DOMINION — 절차적 노이즈 유틸 (값 노이즈·fbm·ridged)

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix, iy, seed) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iy | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

export function makeNoise(seed = 1) {
  function n2(x, y) {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    const fx = x - x0, fy = y - y0;
    const u = fade(fx), v = fade(fy);
    const a = hash2(x0, y0, seed), b = hash2(x0 + 1, y0, seed);
    const c = hash2(x0, y0 + 1, seed), d = hash2(x0 + 1, y0 + 1, seed);
    return ((a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v) * 2 - 1;
  }
  function fbm(x, y, oct = 4, gain = 0.5, lac = 2.02) {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    for (let i = 0; i < oct; i++) {
      sum += n2(x * freq + i * 17.13, y * freq - i * 9.71) * amp;
      norm += amp; amp *= gain; freq *= lac;
    }
    return sum / norm;
  }
  function ridged(x, y, oct = 4) {
    let amp = 1, freq = 1, sum = 0, norm = 0;
    for (let i = 0; i < oct; i++) {
      let n = 1 - Math.abs(n2(x * freq + i * 7.31, y * freq + i * 3.17));
      n *= n;
      sum += n * amp; norm += amp; amp *= 0.5; freq *= 2.05;
    }
    return sum / norm;
  }
  return { n2, fbm, ridged };
}
