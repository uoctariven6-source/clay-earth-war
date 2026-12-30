# EARTH DOMINION — Clay Earth War (1차: 클레이 3D 지구본 + 미니어처 세계)

점토(클레이) 질감의 3D 지구본과 그 위를 살아 움직이는 미니어처 세계(색깔별 클레이 졸라맨 · 바람에 흔들리는 나무 · 궤도 비행기 · 출렁이는 바다)를
Three.js로 구현하고, Express + Neon Postgres 기반 전쟁 게임 기초 서버를 붙인 1차 완성본입니다.

- 라이브: https://clay-earth-war.onrender.com
- 저장소: https://github.com/uoctariven6-source/clay-earth-war
- 스택: Node.js 20 + Express + pg + Three.js r169(로컬 번들) + Neon Postgres(무료) + Render Free (Virginia)

## 주요 기능

### 1. 4단계 초고범위 줌
| 단계 | 버튼 | 내용 |
| --- | --- | --- |
| 0단계 | `전체` | 지구 전체와 대륙 현황 (나무 등 미니어처는 LOD로 숨김) |
| 1단계 | `1차` | 캐릭터가 보일까 말까 하는 거리 (대륙 확대, 나무·비행기 보임) |
| 2단계 | `2차` | 전쟁 지역을 넓게 보는 거리 (근접 로컬 궤도, R=0.30) |
| 3단계 | `3차` | 졸라맨을 터치·조종할 수 있는 초근접 거리 (R=0.045) |

- 지구본 모드: `OrbitControls` + 거리 적응형 `rotateSpeed` / `zoomSpeed` / 카메라 `near`·`far` 클리핑.
- 근접 모드(고도 0.30 이하로 내려오면 자동 전환): 캐릭터 주변을 도는 로컬 궤도 카메라(한 손가락 드래그 회전, 핀치/휠 확대, 지면 탭 이동).
- 모바일: 한 손가락 회전 · 두 손가락 핀치 줌 · 한 손가락 탭 선택, 하단 `전체/1차/2차/3차` 버튼.
- LOD: 거리에 따라 근접 점토 요철 셰이더(`uClose`), 노멀 강도, 대기 글로우 페이드, 나무 표시 여부, 품질(`high/mid/low`) 자동 선택.

### 2. 클레이 지구본
- 실제 지구 데이터로 베이크한 4096×2048 등장방형 텍스처 3종(`tools/bake_textures.py`):
  - `clay_color.webp` — 초원/숲(연두·초록), 사막(황토), 눈·얼음(흰 점토), 심해~연안(파랑) 알베도
  - `clay_height.png` — 해저 기복 + 도톰한 대륙판 + 산맥(히말라야·알프스 등) + 극지 얼음판 (변위 `displacementMap`, 768×384 세그먼트)
  - `clay_normal.webp` — 손으로 빚은 점토 결(굴곡·긁힘·손자국)
- 바다 파도: 셰이더 주입으로 바다 영역에만 출렁이는 노멀 애니메이션 + 낮은 러프니스(하이라이트) 적용.
- 대기권: 프레넬 방식 푸른 글로우 셰이더(먼 거리에서만), 4,200개 별(흰색·푸른빛·따뜻한 색, 크기·반짝임 다양).

### 3. 미니어처 세계 (상대 크기 비율: 졸라맨 키 = H = 지구 반지름의 0.5%)
- **클레이 졸라맨 8명** — 플레이어별 색상 팔레트(빨강·파랑·에메랄드·노랑·보라·주황·청록·분홍), 기본 플레이어는 빨간 졸라맨(서울).
  - 둥근 큰 머리·몸통·팔·다리·손·발을 클레이 재질(점토 노멀 텍스처)로 모델링.
  - 대기 시 호흡 모션, 이동 시 팔·다리 교차 스윙 + 상체 기울임 + 상하 바운스.
  - 3차 근접에서 졸라맨 탭 → 선택(흰 링 + 정보 카드), 지면 탭 → 그 지점으로 지표면을 따라 걸어감.
- **클레이 나무** — 키 2.5H~4.5H, 1,500그루(InstancedMesh), 숲 클러스터 배치, 정점 셰이더 바람 흔들림. 0단계에서는 숨김(LOD).
- **클레이 비행기 2대** — 날개폭 약 6.5H(0.032), 고도 1.09~1.10(나무 위 대기권)에서 대권 궤도를 천천히 비행, 프로펠러 회전.

### 4. 서버 / 전쟁 게임 기초
- `GET /api/health` — 버전 1.0.0 및 DB 연결 상태
- `GET /api/geo/reverse?lat=&lng=` — 위도·경도 → 대륙·지역·국가(한국어)·바다 이름 (Natural Earth 1:110m, `public/data/world_regions.json`)
- `GET /api/war/meta` · `GET /api/war/games` · `POST /api/war/games` · `GET /api/war/games/:code`
- `POST /api/war/games/:code/players` · `POST /api/war/games/:code/territories/:tcode/claim`
- 테이블(IF NOT EXISTS): `war_games`, `war_territories`, `war_players`, `war_actions` — 기본 게임 `world`(대륙 7개 영토) 시드.

## 로컬 실행
```bash
npm install
DATABASE_URL="postgresql://..." npm start        # http://localhost:3000
# 샌드박스(5432 차단)에서는 WebSocket 드라이버 사용:
DB_DRIVER=neon DATABASE_URL="postgresql://..." npm start
```
- 품질 강제: `/?q=high|mid|low`
- 텍스처 재생성: `python3 tools/bake_textures.py <원본_데이터_폴더> public/assets`
- 지역 데이터 재생성: `node tools/build_geo.mjs <ne_110m_admin_0_countries.geojson>`

## 테스트
```bash
npm test        # 단위/API 28개 (격리 스키마, 종료 시 삭제)
npm run e2e     # Playwright 데스크톱 1440×900 + 모바일 390×844, 40개 체크 + 스크린샷
```
E2E 스크린샷은 `/workspace/downloads/earth-dominion-*.png`에 저장됩니다.

## 데이터 출처
- Natural Earth 1:110m Admin 0 Countries (public domain) — 역지오코딩·지역명
- Solar System Scope 8K Earth day map, three-globe earth-topology / earth-water (공개 Earth 데이터) — 클레이 텍스처 베이크 원본(저장소에는 베이크 결과만 포함)

## 비밀값
`DATABASE_URL`은 Render 환경 변수로만 설정하며 저장소/코드/README에 포함하지 않습니다.
