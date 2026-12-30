#!/usr/bin/env python3
"""Clay Earth 텍스처 베이커 (메모리 절약형).

실측 지구 데이터(자연색 지도, GEBCO 계열 고도, 육지/바다 마스크)를 이용해
클레이(점토) 느낌의 지구본용 4096x2048 등장방형 텍스처 3종을 생성한다.

  clay_color.webp   알베도(점토 색): 초원/사막/눈·얼음/심해~연안
  clay_height.png   8비트 높이(변위): 해저 기복 + 도톰한 대륙판 + 산맥 + 극지 얼음판
  clay_normal.webp  탄젠트 공간 노멀: 손으로 빚은 점토 결(굴곡·긁힘·손자국)

사용:
  python3 tools/bake_textures.py <source_dir> <out_dir>
"""
import sys
import os
import gc
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
Image.DISABLE_OPENJPEG_WARNINGS = True

W, H = 4096, 2048
DISPLACEMENT_SCALE = 0.09

SRC = sys.argv[1] if len(sys.argv) > 1 else '/workspace/clay-earth-war-src'
OUT = sys.argv[2] if len(sys.argv) > 2 else '/workspace/clay-earth-war/public/assets'
PREV = os.path.join(SRC, 'preview')
os.makedirs(OUT, exist_ok=True)
os.makedirs(PREV, exist_ok=True)

F32 = np.float32


def smoothstep(e0, e1, x, out=None):
    t = np.clip((x - np.float32(e0)) / np.float32(e1 - e0), 0.0, 1.0)
    t *= t * (3.0 - 2.0 * t)
    return t


def resize_f(arr, w, h, resample=Image.BICUBIC):
    im = Image.fromarray(np.ascontiguousarray(arr, dtype=F32), mode='F')
    out = np.asarray(im.resize((w, h), resample), dtype=F32)
    del im
    return out.copy()


def value_noise(w, h, gx, gy, seed):
    r = np.random.default_rng(seed)
    grid = r.random((gy, gx), dtype=F32)
    ext = np.concatenate([grid, grid[:, :1]], axis=1)
    im = Image.fromarray(ext, mode='F')
    ext_w = int(round(w * (gx + 1) / gx))
    res = np.asarray(im.resize((ext_w, h), Image.BICUBIC), dtype=F32)
    out = np.clip(res[:, :w], 0.0, 1.0).copy()
    del im, res, grid, ext
    return out


def fbm(w, h, gx, octaves, seed, persistence=0.5, lacunarity=2.0, ridged=False):
    total = np.zeros((h, w), dtype=F32)
    amp = 1.0
    norm = 0.0
    g = float(gx)
    for i in range(octaves):
        cx = max(2, int(round(g)))
        cy = max(1, int(round(g / 2.0)))
        n = value_noise(w, h, cx, cy, seed + i * 101)
        if ridged:
            n = 1.0 - np.abs(n * 2.0 - 1.0)
            n *= n
        total += n * F32(amp)
        norm += amp
        amp *= persistence
        g *= lacunarity
        del n
    total /= F32(norm)
    return total


def blur(arr, sigma):
    h, w = arr.shape
    fy = np.fft.fftfreq(h).astype(F32)[:, None]
    fx = np.fft.rfftfreq(w).astype(F32)[None, :]
    g = np.exp(-2.0 * (np.pi ** 2) * (sigma ** 2) * (fx * fx + fy * fy)).astype(F32)
    F = np.fft.rfft2(arr)
    out = np.fft.irfft2(F * g, s=(h, w)).astype(F32)
    del F, g, fx, fy
    return out


LAT = (90.0 - (np.arange(H, dtype=F32) + F32(0.5)) / H * 180.0)[:, None]  # (H,1)

print('[1/7] 소스 데이터 로드...')
water = np.asarray(Image.open(os.path.join(SRC, 'earth-water.png')).convert('L').resize((W, H), Image.BICUBIC), dtype=F32) / 255.0
land_raw = 1.0 - water
del water
land = smoothstep(0.30, 0.70, land_raw)

topo = np.asarray(Image.open(os.path.join(SRC, 'earth-topology.png')).convert('L').resize((W, H), Image.BICUBIC), dtype=F32) / 255.0
elev = np.clip(topo, 0.0, 1.0)
del topo
# 고산 지대의 호수 구멍(티베트 고원 등)을 육지로 메워 산맥이 끊기지 않게 한다
land = np.maximum(land, smoothstep(0.30, 0.45, elev))
elev *= land
print('  loaded, mem arrays ready')

print('[2/7] 해양 기복(ocean relief)...')
ocean_h = fbm(W, H, 18, 6, seed=11, persistence=0.56, ridged=True)
t = fbm(W, H, 40, 5, seed=37, persistence=0.52)
ocean_h *= 0.48; ocean_h += 0.32 * t; del t
t = fbm(W, H, 140, 4, seed=71, persistence=0.5, ridged=True)
ocean_h += 0.20 * t; del t
shelf = blur(land, 18.0)
shelf = np.clip(shelf * 1.6, 0.0, 1.0)

print('[3/7] 육지 지형(고도 + 산맥 리지)...')
mountain = smoothstep(0.14, 0.52, elev)
ridge_hi = fbm(W, H, 120, 5, seed=203, persistence=0.58, ridged=True)
t = fbm(W, H, 44, 4, seed=211, persistence=0.55, ridged=True)
land_detail = ridge_hi * 0.62; land_detail += 0.38 * t; del ridge_hi, t

north_ice = smoothstep(77.0, 82.5, LAT) * np.ones((1, W), dtype=F32)
south_ice = smoothstep(-61.0, -66.0, LAT) * np.clip(land_raw * 1.15, 0.0, 1.0)
ice = np.maximum(north_ice, south_ice); del north_ice, south_ice

print('[4/7] 높이맵 합성...')
e_curve = np.power(np.clip(elev, 0.0, 1.0), 0.82)
ocean_base = ocean_h * 0.118
ocean_base += shelf * 0.050
ocean_base += 0.150
ocean_base *= (1.0 - land)

land_base = e_curve * 0.46
land_base += 0.47
t = land_detail * (0.13 + 0.24 * mountain)
t *= (0.35 + 0.65 * e_curve)
land_base += t
del t
land_base *= land

height = ocean_base + land_base
del ocean_base, land_base
ice_relief = land_detail * 0.65 + 0.35
ice_base = ice_relief * 0.10 + 0.50
np.maximum(height, ice_base, out=height)
# ice 마스크가 0<ice<1인 경계는 부드럽게
height *= (1.0 - ice)
height += ice_base * ice
np.clip(height, 0.0, 1.0, out=height)
del ice_relief, ice_base, ice, e_curve

# 미세 클레이 결(굴곡 + 긁힘 + 손자국 + 붓자국)
micro = fbm(W, H, 72, 5, seed=307, persistence=0.56); micro *= 0.42
t = fbm(W, H, 200, 4, seed=401, persistence=0.6, ridged=True); micro += 0.24 * t; del t
t = fbm(W, H, 26, 4, seed=503, persistence=0.55); micro += 0.18 * t; del t
brush_raw = value_noise(W, H, 52, 210, 601)
t = brush_raw - blur(brush_raw, 3.0); t += 0.5; np.clip(t, 0.0, 1.0, out=t)
micro += 0.16 * t
del brush_raw, t

micro_amp = 0.105 * (1.0 - land)
micro_amp += 0.115 * land
micro_amp += 0.085 * mountain
micro -= 0.5
micro *= micro_amp
field = height + micro
np.clip(field, 0.0, 1.05, out=field)
del micro_amp
# 표면 기복 상대값(굴곡 하이라이트/그늘 베이킹용)
relief_rel = field - blur(field, 9.0)
# 노멀 전용: 미세 결을 조금 더 키운 표면
micro *= 3.0
micro += field
np.clip(micro, 0.0, 2.0, out=micro)
print('  height done')

print('[5/7] 알베도(점토 색) 합성...')
day = np.asarray(Image.open(os.path.join(SRC, '8k_earth_daymap.jpg')).convert('RGB').resize((W, H), Image.LANCZOS), dtype=F32)
day /= 255.0
DR = day[:, :, 0]; DG = day[:, :, 1]; DB = day[:, :, 2]

v = np.maximum(np.maximum(DR, DG), DB)
mn = np.minimum(np.minimum(DR, DG), DB)
sat = (v - mn) / (v + 1e-5)
del mn
lum = DR * 0.30 + DG * 0.59 + DB * 0.11

greenness = DG - (DR + DB) * 0.5
green01 = smoothstep(0.002, 0.062, greenness)
del greenness
t = fbm(W, H, 12, 3, seed=733); t -= 0.5; t *= 0.18
green01 += t; del t
np.clip(green01, 0.0, 1.0, out=green01)

# 초원/숲
g_t = (lum - 0.14) / 0.32; g_t += 0.10; np.clip(g_t, 0.0, 1.0, out=g_t)
gr = 52 + 80 * g_t; gg = 92 + 80 * g_t; gb = 36 + 20 * g_t; del g_t
# 사막/황토
t_t = (lum - 0.42) / 0.40; t_t += 0.15; np.clip(t_t, 0.0, 1.0, out=t_t)
tr = 162 + 66 * t_t; tg = 110 + 70 * t_t; tb = 66 + 58 * t_t; del t_t
del lum

R = tr; R -= tr * green01; gr *= green01; R += gr; del gr, tr
G = tg; G -= tg * green01; gg *= green01; G += gg; del gg, tg
B = tb; B -= tb * green01; gb *= green01; B += gb; del gb, tb, green01

# 산맥/고위도 눈
snow_nat = smoothstep(0.60, 0.80, v) * (1.0 - smoothstep(0.07, 0.20, sat))
del sat, v
snow_elev = smoothstep(0.30, 0.56, elev) * (0.55 + 0.45 * mountain)
snow_amp = np.maximum(snow_nat * 0.95, snow_elev * 1.15)
del snow_elev
np.clip(snow_amp, 0.0, 1.0, out=snow_amp)
# 북극해/남극 얼음판 색
ice = np.maximum(smoothstep(77.0, 82.5, LAT) * np.ones((1, W), dtype=F32),
                 smoothstep(-61.0, -66.0, LAT) * np.clip(land_raw * 1.15, 0.0, 1.0))
t = ice * 0.92
np.maximum(snow_amp, t, out=snow_amp)
del t, ice, snow_nat

snow_shade = land_detail * 1.15; snow_shade -= 0.15; np.clip(snow_shade, 0.0, 1.0, out=snow_shade)
snow_shade *= 0.20; snow_shade += 0.80
sr = snow_shade * 244.0
sg = snow_shade * 241.0
sb = snow_shade * 234.0
del snow_shade

R -= R * snow_amp; sr *= snow_amp; R += sr; del sr
G -= G * snow_amp; sg *= snow_amp; G += sg; del sg
B -= B * snow_amp; sb *= snow_amp; B += sb; del sb, snow_amp

# --- 바다 ---
t = blur(ocean_h, 6.0)
depth_shade = ocean_h - t; depth_shade *= 1.8
depth_shade += (ocean_h - 0.5) * 1.15
depth_shade += 0.5
np.clip(depth_shade, 0.0, 1.0, out=depth_shade)
del t

om_r = 8 + (17 - 8) * depth_shade
om_g = 46 + (86 - 46) * depth_shade
om_b = 112 + (168 - 112) * depth_shade
del depth_shade
sh = shelf * 0.85; np.clip(sh, 0.0, 1.0, out=sh); sh *= 0.55
om_r *= (1.0 - sh); om_r += 48.0 * sh
om_g *= (1.0 - sh); om_g += 136.0 * sh
om_b *= (1.0 - sh); om_b += 198.0 * sh
del sh, shelf
t = fbm(W, H, 80, 3, seed=811); t -= 0.5
om_r += t * 14.0; om_g += t * 18.2; om_b += t * 25.2
del t, ocean_h

R = R * land + om_r * (1.0 - land)
G = G * land + om_g * (1.0 - land)
B = B * land + om_b * (1.0 - land)
del om_r, om_g, om_b, land_raw, land_detail, mountain, elev, DR, DG, DB

# 기복 하이라이트/그늘 베이킹(점토의 입체감을 알베도에도 살짝)
rr = relief_rel * 255.0 * 3.2
rr *= 0.62 + 0.38 * land
np.clip(rr, -42.0, 46.0, out=rr)
R += rr; G += rr; B += rr
del rr, relief_rel, land
# 전체 점토 얼룩/그레인
t = fbm(W, H, 300, 3, seed=907); t -= 0.5; t *= 9.0
b2 = fbm(W, H, 9, 3, seed=911); b2 -= 0.5; b2 *= 12.0
np.clip(R + t + b2, 0.0, 255.0, out=R)
np.clip(G + t + b2, 0.0, 255.0, out=G)
np.clip(B + t + b2, 0.0, 255.0, out=B)
del t, b2, day
gc.collect()
color = np.stack([R, G, B], axis=-1)
del R, G, B
color8 = np.clip(color + 0.5, 0, 255).astype(np.uint8)
del color
save_color_preview = Image.fromarray(color8, 'RGB')
save_color_preview.resize((1024, 512), Image.LANCZOS).save(os.path.join(PREV, 'baked_color.png'))
save_color_preview.save(os.path.join(OUT, 'clay_color.webp'), quality=90, method=4)
del save_color_preview, color8
gc.collect()

print('[6/7] 높이맵 저장...')
h8 = np.clip(field / 1.05 * 255.0 + 0.5, 0, 255).astype(np.uint8)
Image.fromarray(h8, 'L').save(os.path.join(OUT, 'clay_height.png'), optimize=True)
Image.fromarray(h8, 'L').resize((1024, 512), Image.LANCZOS).save(os.path.join(PREV, 'baked_height.png'))
del h8, field
gc.collect()

print('[7/7] 노멀맵 계산·저장...')
# nx = -dH/dcol, ny = +dH/drow (행 증가 = 남쪽 = -v)
col_n = np.roll(micro, -1, axis=1)
col_p = np.roll(micro, 1, axis=1)
dx = col_n; dx -= col_p; dx *= 0.5
del col_n, col_p
row_n = np.roll(micro, -1, axis=0)
row_p = np.roll(micro, 1, axis=0)
dy = row_n; dy -= row_p; dy *= 0.5
del row_n, row_p, micro
# 극지(등장방형 수렴 지점)에서는 노멀 왜곡을 완화해 방사형 줄무늬를 막는다
abs_lat = np.abs(90.0 - (np.arange(H, dtype=F32) + F32(0.5)) / H * 180.0)
pol_fade = 1.0 - smoothstep(68.0, 80.0, abs_lat)
dx *= pol_fade[:, None]
dy *= pol_fade[:, None]
S = F32(DISPLACEMENT_SCALE * (W / (2.0 * np.pi)) * 0.9)
nx = dx; nx *= -S
ny = dy; ny *= S
del dx, dy
inv = nx * nx; inv += ny * ny; inv += 1.0; np.sqrt(inv, out=inv); inv = 1.0 / inv
nx *= inv; ny *= inv
nz = inv
n8 = np.empty((H, W, 3), dtype=np.uint8)
n8[:, :, 0] = np.clip(nx * 127.5 + 127.5 + 0.5, 0, 255).astype(np.uint8)
n8[:, :, 1] = np.clip(ny * 127.5 + 127.5 + 0.5, 0, 255).astype(np.uint8)
n8[:, :, 2] = np.clip(nz * 127.5 + 127.5 + 0.5, 0, 255).astype(np.uint8)
del nx, ny, nz, inv
im = Image.fromarray(n8, 'RGB')
im.resize((1024, 512), Image.LANCZOS).save(os.path.join(PREV, 'baked_normal.png'))
im.save(os.path.join(OUT, 'clay_normal.webp'), quality=96, method=4)
print('완료:', os.listdir(OUT))
