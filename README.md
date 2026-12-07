# 인스타그램 카드뉴스 생성기

`slides.json` → HTML 템플릿 → Playwright(Chromium) → `output/01.png`, `02.png` … (1080×1350)

## 실행

```bash
npm install
npx playwright install chromium   # 처음 한 번만
npm run build                     # = node generate.js
```

다른 파일·경로 지정: `node generate.js my-slides.json --out dist`

## slides.json

```json
{
  "meta": { "brand": "WORK LAB", "handle": "@worklab.daily" },
  "slides": [
    { "type": "cover", "tag": "...", "title": "...", "subtitle": "..." },
    { "type": "body",  "kicker": "...", "title": "...", "body": "...", "bullets": ["...", "..."] },
    { "type": "cta",   "title": "...", "body": "...", "button": "...", "follow": "..." }
  ]
}
```

- `\n` 줄바꿈, `**텍스트**` 메인 컬러 강조
- 본문 슬라이드의 페이지 번호(02 / 07)는 자동
- `bullets`는 생략 가능

## 템플릿 (`templates/`)

| 파일 | 레이아웃 | 글자 수 한도 |
|---|---|---|
| `cover.html` | 네이비 배경, 태그 + 큰 제목 + 부제 | 제목 4줄, 부제 2줄, 태그 1줄 |
| `body.html` | 밝은 배경, 단계 라벨 + 제목 + 본문 + 불릿 카드 | 제목 3줄, 본문 5줄, 불릿은 남은 공간 |
| `cta.html` | 네이비 배경, 가운데 정렬 + 저장 버튼 | 제목 3줄, 본문 3줄, 버튼·팔로우 1줄 |

공통 스타일·컬러(초록 `--main: #166534`, 노랑·주황 포인트)·안전 여백은 `templates/base.css`.
폰트는 `fonts/PretendardVariable.woff2`(SIL OFL 1.1)를 로컬로 불러오므로 오프라인에서도 동일하게 나옵니다.

## 자동 검수

PNG 저장 직후 각 슬라이드에서 다음을 확인하고, 하나라도 걸리면 슬라이드·필드별로 출력한 뒤 종료 코드 1로 끝납니다.

1. `data-fit` 텍스트 박스의 세로/가로 넘침 (위 줄 수 한도 초과 포함)
2. 텍스트가 안전 여백(96px) 밖으로 나갔는지
3. 텍스트 영역끼리 겹치는지 (예: 본문이 푸터를 침범)
4. Pretendard 로드 여부
5. 저장된 PNG를 다시 열어 1080×1350인지, 빈 이미지가 아닌지

렌더링된 HTML은 `.build/`에 남으니 문제가 생기면 브라우저로 열어 확인할 수 있습니다.

## 인스타그램 자동 게시

| 파일 | 역할 |
|---|---|
| `autopost.config.json` | 계정 주제, 대상 독자, 말투, 피할 주제, 이미지 공개 주소 |
| `AUTOPOST.md` | 예약 실행 때마다 따르는 절차: 주제 선정 → 글 작성 → 생성·검수 → 푸시 → 게시 |
| `publish.js` | `posts/<폴더>`의 JPG를 캐러셀로 게시 (`--dry-run`이면 점검만) |
| `history.json` | 게시한 주제 기록, 중복 방지용 |
| `posts/` | 게시물별 slides.json과 이미지 보관. 공개 주소로 인스타그램이 가져감 |

인스타그램 API는 JPEG 공개 주소만 받기 때문에, `generate.js`가 `jpg/` 폴더에 업로드용 사본을 함께 만듭니다.
토큰은 `IG_ACCESS_TOKEN` 환경변수로 넣습니다. 클라우드 세션에서는 저장된 보안 키가 자동으로 들어갑니다.
