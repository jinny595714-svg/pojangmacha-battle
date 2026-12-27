# 🍢 지니의 심야 포장마차 — ⚔️ 2인 매출 대결

〈지니의 심야 포장마차〉 v11을 기반으로 **같은 링크로 둘이 접속해 2분/3분 동안 매출을 겨루는** 가벼운 웹 게임입니다.
혼자 하면 기존처럼 연습 모드(브라우저에 자동 저장), `⚔️ 2인 대결`을 누르면 1초 폴링으로 실시간 대결을 합니다.

- `public/index.html` — 게임 전체 (한 파일, 외부 라이브러리 없음 · 상단 3D 카운터만 Three.js CDN)
- `api/room.js` — 대결 방 API (Vercel Serverless 함수, 외부 패키지 없음)
- `scripts/local-server.mjs` — 내 컴퓨터에서 미리 해 보는용 로컬 서버

### 🎥 V13 — 상단 카운터 3D (하이브리드)

상단 카운터(1·2·3번 테이블)에 **Three.js 3D 연출**을 얹었습니다. 나머지(하단 6개 조리대·주문 로직·2인 대결)는 그대로입니다.

- 3D: 밤하늘·달, 주황 천막과 알전구, 짙은 남색 벽, 원목 카운터와 둥근 스툴, 손님 캐릭터 3명, 초록 분식 접시와 음식·김
- 손님 연기: 입장(통통 튀며 착석) · 대기(숨쉬기·고개 까딱·손 흔들기) · 조급(몸 흔들림·앞으로 기울기·땀방울) · 서빙(접시에 음식·김·두 손 들고 점프) · 퇴장
- 말풍선·테이블 번호·터치 영역은 HTML 그대로 3D 좌석 위에 정확히 정렬(측정 오차 2px 이내)
- 안전 폴백: WebGL 미지원 · CDN 차단 · 컨텍스트 손실 · 초기화 실패 시 **자동으로 기존 2D SVG 화면**으로 복귀
- 진단: 콘솔에서 `window.__poja3d.state()` (active/status/reason/cdn/프레임/좌석), `window.__poja3d.getLayout()`(좌석·말풍선 정렬 좌표), `window.__poja3d.fallback('이유')`(강제 폴백)
- 성능: devicePixelRatio 최대 2 · 그림자 없이 절차적 재질/라이트 · 프레임이 느린 기기에서는 해상도를 한 단계 자동 하향(회복 가능)

### 🛠 V14 — 업그레이드 Lv.3 성장형 + 코드리뷰 수정

`밤 장보기`의 포장마차 업그레이드를 **1회 구매 → Lv.1 → Lv.2 → Lv.3 성장형**으로 확장하고 신규 2종을 추가했습니다.

| 업그레이드 | Lv.1 | Lv.2 | Lv.3 |
|---|---|---|---|
| 큰 철판 | 떡볶이 탐 25%↓ (₩12,000) | 40%↓ (₩16,000) | 55%↓ (₩22,000) |
| 황금 양념장 | 양념 맞히면 별점 +1 (₩14,000) | +1 · 판매가 +₩500 (₩18,000) | +1 · 판매가 +₩1,000 (₩24,000) |
| 고급 어묵 | 어묵탕 +₩500 (₩12,000) | +₩1,000 (₩16,000) | +₩1,500 (₩22,000) |
| 네온 간판 | 별 3개 팁 +50% (₩18,000) | +80% (₩22,000) | +120% (₩30,000) |
| 화력 업 | 익힘·젓기 +25% (₩16,000) | +40% (₩20,000) | +55% (₩26,000) |
| 특대 튀김 솥 (신규) | 노릇해진 뒤 탐 20%↓ (₩11,000) | 32%↓ (₩15,000) | 44%↓ (₩21,000) |
| VIP 알전구 (신규) | 인내심 +8% · 팁 +10% (₩15,000) | +16% · +20% (₩20,000) | +24% · +30% (₩28,000) |

- 상점 카드: `Lv.1 → Lv.2` 배지 · 진행 점(● ○ ○) · 현재/다음 단계 효과 · 단계별 비용 · `MAX ✓` 완료 표시
- **저장 호환**: 기존 `upgrades: { id: true }`(또는 배열)는 불러올 때 자동으로 **Lv.1**로 변환됩니다.
- **대결 공정 룰**: ⚔️ 2인 대결 중에는 연습 모드 업그레이드 효과를 적용하지 않습니다(3D VIP 알전구 후광 포함).
- 코드리뷰 수정: 대결 중 도움말 일시정지 불공정 제거 · 상대 퇴장 시 참가자 자리(slot) 보정 · 최종 점수 sync 실패 재전송 · 방 입장 시 주소에 `?room=CODE` 유지(새로고침 이어하기) · 상대 연결 끊김 표시 · 저장소 차단 폴백 확인

---

## 1) 내 컴퓨터에서 먼저 해 보기 (선택)

```bash
node scripts/local-server.mjs
# → 브라우저에서 http://127.0.0.1:8788/ 열기
```

## 2) GitHub 저장소 만들기

1. github.com → **New repository**
2. 이름: **`pojangmacha-battle`** (Public 또는 Private 모두 가능)
3. README·.gitignore는 추가하지 말고 **Create repository**
4. 이 폴더에서 아래 명령을 그대로 붙여넣기

```bash
git remote add origin https://github.com/<내깃허브아이디>/pojangmacha-battle.git
git push -u origin main
```

## 3) Vercel에 올리기 (무료)

1. vercel.com → **Add New… → Project**
2. **Import Git Repository** → `pojangmacha-battle` 선택
3. 설정은 그대로 두고 **Deploy** (Framework: Other, Output Directory: `public` — `vercel.json`에 이미 적혀 있음)
4. 1분 뒤 `https://pojangmacha-battle.vercel.app` 같은 주소가 나옵니다.

> ⚠️ **Upstash Redis를 연결하지 않으면** 방 저장이 그 서버 인스턴스의 메모리에만 남습니다.
> Vercel은 요청이 여러 인스턴스로 나뉠 수 있어서, 실제로 두 사람이 안정적으로 대결하려면 아래 4)를 권장합니다.

## 4) (권장) Upstash Redis 무료 연결 — 2분이면 끝

1. vercel.com → 이 프로젝트 → **Storage → Create Database → Upstash Redis** (또는 upstash.com에서 무료 DB 생성)
2. 프로젝트에 연결하면 환경변수 `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`
   (Vercel KV 이름이면 `KV_REST_API_URL`, `KV_REST_API_TOKEN`)이 자동으로 들어갑니다.
3. **Deployments → ⋯ → Redeploy** 한 번 누르면 적용 끝.
4. 방 데이터는 **2시간(TTL)** 뒤 자동 삭제됩니다.

---

## 5) 노는 법

1. **⚔️ 2인 대결** → 닉네임(최대 10자) → 제한 시간 **2분 / 3분** → **방 만들기**
2. **초대 링크 복사** → 친구에게 보내기 (`https://…/?room=ABCD`)
3. 친구가 링크를 열고 **참가** → 둘 다 **준비 완료** → **3 · 2 · 1 · 영업 시작!**
4. 2분(또는 3분) 동안 직접 조리해 서빙! 상단 바에서 실시간 매출 비교, 🔥😂👏⚡ 이모지로 응원/도발
5. 끝나면 **🎉 승리! / 😅 아쉽다! / 🤝 무승부!** 결과 카드 → **한 판 더!(리매치)** · **결과 문구 복사**

- 동점이면 **서빙 수**가 많은 쪽이 승리, 그래도 같으면 무승부예요.
- 연습 모드 기록(일차·순수익·도장)과 업그레이드 레벨은 대결 중에 건드리지 않으며, 대결 중에는 업그레이드 효과가 적용되지 않습니다(공정 룰).

---

## API 메모 (개발용)

| 요청 | 본문 | 결과 |
|---|---|---|
| `POST /api/room?action=create` | `{ nickname, durationSec }` | `{ code, playerId, slot, room }` |
| `POST /api/room?action=join` | `{ code, nickname }` | `{ code, playerId, slot, room }` |
| `POST /api/room?action=ready` | `{ code, playerId, ready }` | `{ room }` (둘 다 ready → `startAt = now + 3500`) |
| `POST /api/room?action=sync` | `{ code, playerId, sales, served, combo, bestCombo?, emoji?, final? }` | `{ room }` |
| `GET /api/room?action=state&code=XXXX` | – | `{ room }` |
| `POST /api/room?action=rematch` | `{ code, playerId }` | `{ room }` (점수 초기화 후 waiting) |
| `POST /api/room?action=leave` | `{ code, playerId }` | `{ room }` (방 나가기) |

모든 응답에 `storage: "redis" | "memory"` 와 `serverNow`(서버 ms)가 포함됩니다.
