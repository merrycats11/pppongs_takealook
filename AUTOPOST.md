# 자동 게시 절차 (예약 실행 때마다 이 순서대로)

설정은 `autopost.config.json`, 지난 게시물은 `history.json`. 콘텐츠는 가디언 API(비상업용 개발자 키)만 사용.
날짜·요일은 모두 한국 시간(Asia/Seoul) 기준. `<YYYY-MM-DD>` = 오늘 날짜.

## 0. 준비
- `npm install`, `playwright install`은 하지 않는다(Playwright·Chromium은 환경에 이미 있음, 글꼴은 `fonts/`에 있음).
- 토큰·키는 클라우드 프록시가 자동으로 넣는다. 환경변수를 만들거나 토큰을 출력하지 않는다.
- 커밋 작성자: `git -c user.name="merrycats11" -c user.email="merrycats11@users.noreply.github.com" commit ...`, 브랜치는 `main`.
- **중복 방지:** `history.json`에 `date`(한국 시간 변환)가 오늘인 기록이 있으면 아무것도 하지 않고 끝낸다.

## 1. 뉴스 수집
```
node fetch_news.js --out posts/<YYYY-MM-DD>-news/news.json
```
가디언(The Guardian) 세계·경제·테크·과학·환경·연예 분야에서 많이 본 보도 기사 1건씩(48시간 이내).
가져온 기사가 4건 미만이면 게시하지 않고 중단. 4~6건이면 그 수만큼 카드를 만든다.
`news.json`은 기사 본문이 들어 있어 커밋하지 않는다(.gitignore 처리됨).

## 2. 글 쓰기 → `posts/<YYYY-MM-DD>-news/slides.json`
형식은 `posts/test-guardian/slides.json` 참고. `meta`는 config의 brand(빈 값)/handle. 마무리(cta) 장은 넣지 않음.
- **저작권:** 기사 문장을 번역해 옮기지 말고, `news.json`의 본문에서 **사실만 뽑아 직접 쓴 한국어**로 요약. 인용은 짧은 따옴표 한 구절까지.
- **정확성:** 숫자·이름·날짜는 본문과 다시 대조. 본문에 없는 내용, 추측, 의견은 넣지 않음.
- 표지(cover): tag "📰 M월 D일 (요일) · 해외 뉴스"(게시일, 한국 시간), title "오늘의\n**해외 뉴스** N"(N=기사 수), subtitle "분야 나열, 지금 해외에서 많이 읽히는 기사를 정리했어요." "이번 주" 같은 주 단위 표현은 쓰지 않음.
- 본문(body) 분야당 1장: kicker = 분야명, title 2줄 이하(한 줄 11자 안팎, `**강조**` 1곳), body 2~3문장(110자 이하), emoji 1개(기사 내용을 상징하는 것, 예: 초콜릿 기사 🍫, 배터리 🔋. 국기·인물·폭력·슬픔을 희화화하는 이모지는 피함), bullets 2개(각 18자 이하), source "출처: The Guardian · M월 D일"(기사 발행일).
- caption: `posts/test-guardian/slides.json`의 caption 형식 그대로 — "지금 해외에서 많이 읽히는 뉴스 N가지를 분야별로 정리했어요 📝" / 분야 나열 / "📰 원문 (The Guardian)" + 분야별 링크(https:// 없이) / "※ The Guardian 기사를 바탕으로 직접 요약한 내용입니다."
- hashtags: 고정 태그 해외뉴스, 뉴스요약, 세계뉴스, 오늘의뉴스, 카드뉴스, 가디언, TheGuardian, Global, News
  - 고정 태그 뒤에, 카드 순서대로 기사마다 핵심 키워드 해시태그 2~3개를 덧붙인다 (총 30개 이하, 중복 없이).
  - 키워드는 기사에 나오는 고유명사·주제어: 인물, 기업, 국가·도시, 작품명, 핵심 사건 (예: 테슬라, 스페이스X, 일론머스크, 골든글로브, 오디세이, NASA, 우주망원경).
  - 한국어 표기 우선, 띄어쓰기 없이 붙여 쓴다. 영문 고유명사는 영문 그대로 써도 된다 (NASA). 기호·이모지는 넣지 않는다.
  - 범죄·사고 기사에서 피해자나 일반인 이름은 태그로 쓰지 않는다. 비극을 가볍게 보이게 하는 태그도 쓰지 않는다.
- 가디언 무료 키는 비상업용: 광고·협찬·유료 홍보 게시물에는 쓰지 않음.

## 3. 생성·검수
```
node generate.js posts/<폴더>/slides.json --out posts/<폴더>
```
- 실패(❌)하면 지적된 칸의 문구를 줄이고 다시 실행. 3번 안에 통과하지 못하면 게시하지 말고 중단.
- 통과하면 PNG를 전부 열어 눈으로 확인: 잘린 글자, 어색한 줄바꿈, 오타, 내용 오류.

## 4. 공개 주소에 올리기
(raw.githubusercontent.com의 main 주소는 몇 분간 이전 이미지를 캐시할 수 있어, 항상 커밋 SHA 주소를 쓴다)
`posts/<폴더>`를 커밋하고 `main`에 푸시한 뒤, 아래 시험 실행이 통과할 때까지 기다린다(최대 2분).
```
node publish.js posts/<폴더> --base-url <config.image_base_url에서 main 대신 방금 푸시한 커밋 SHA(git rev-parse HEAD)> --dry-run
```

## 5. 게시
```
node publish.js posts/<폴더> --base-url <config.image_base_url에서 main 대신 방금 푸시한 커밋 SHA(git rev-parse HEAD)>
```
성공하면 갱신된 `history.json`을 커밋·푸시한다.

## 실패했을 때
게시하지 않고 멈춘다. 오류 내용을 마지막 메시지에 그대로 남긴다.
게시 단계에서 실패했다면 같은 실행 안에서 한 번만 다시 시도하고, 그래도 실패하면 멈춘다(중복 게시 방지).
토큰 오류(OAuth, code 190)면 "인스타그램 토큰 만료 또는 무효 — 재발급 필요"라고 남긴다.

## 끝나면
마지막 메시지에 게시 링크와 분야별 기사 제목(한국어 요약 제목)을 남긴다.
