#!/usr/bin/env node
/**
 * 가디언(The Guardian) 분야별 대표 기사 수집
 *   node fetch_news.js [--out news.json]
 *
 * 분야마다: 많이 본 기사(mostViewed) → 편집자 추천(editorsPicks) → 최신 기사 순으로
 * 48시간 이내의 보도 기사(tone/news, 라이브블로그·칼럼·리뷰·퀴즈 제외) 1건을 고름. 이미 고른 기사는 다른 분야에서 제외.
 * 이전 게시물(posts 아래 각 slides.json 캡션)에 이미 실린 기사도 제외해, 연달아 같은 기사가 올라가지 않게 함.
 *
 * 키: 환경변수 GUARDIAN_API_KEY. 클라우드 세션에서는 프록시가 저장된 키를 넣어 주므로 비워 둬도 됨.
 * 이용 조건: 가디언 개발자 키는 비상업용. 카드뉴스에는 출처(The Guardian)와 원문 링크를 반드시 표시.
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

if (process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY) {
  const r = spawnSync(process.execPath, ["--no-warnings", ...process.argv.slice(1)], {
    stdio: "inherit",
    env: { ...process.env, NODE_USE_ENV_PROXY: "1" },
  });
  process.exit(r.status ?? 1);
}

const SECTIONS = [
  { id: "world", label: "세계" },
  { id: "business", label: "경제" },
  { id: "technology", label: "테크" },
  { id: "science", label: "과학" },
  { id: "environment", label: "환경" },
  { id: ["culture", "film", "music", "tv-and-radio"], label: "연예" }, // 여러 섹션을 묶어 한 분야로
];
const MAX_AGE_H = 48;

const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const OUT = path.resolve(outIdx >= 0 ? args[outIdx + 1] : "news.json");

async function get(endpoint, params) {
  const url = new URL(`https://content.guardianapis.com/${endpoint}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { "api-key": process.env.GUARDIAN_API_KEY || "proxy-injected" } });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.response?.status !== "ok") throw new Error(`${endpoint}: HTTP ${res.status} ${json.message || ""}`);
  return json.response;
}

const strip = (html = "") => html.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

// 이전 게시물 캡션에 적힌 가디언 기사 주소들 (theguardian.com/... 형태)
function previouslyPosted() {
  const set = new Set();
  const postsDir = path.join(__dirname, "posts");
  if (!fs.existsSync(postsDir)) return set;
  for (const d of fs.readdirSync(postsDir)) {
    const f = path.join(postsDir, d, "slides.json");
    if (!fs.existsSync(f) || path.dirname(f) === path.dirname(OUT)) continue;
    try {
      const cap = JSON.parse(fs.readFileSync(f, "utf8")).caption || "";
      for (const m of cap.matchAll(/theguardian\.com\/[^\s]+/g)) set.add(m[0]);
    } catch {}
  }
  return set;
}
const shortUrl = (u) => u.replace(/^https?:\/\/(www\.)?/, "");

async function main() {
  const posted = previouslyPosted();
  const fields = "trailText,bodyText,byline";
  const picked = [];
  const used = new Set();
  const now = Date.now();

  for (const sec of SECTIONS) {
    const ids = [].concat(sec.id);
    const pools = [["많이 본 기사", []], ["편집자 추천", []], ["최신 기사", []]];
    for (const id of ids) {
      const r = await get(id, {
        "show-most-viewed": "true",
        "show-editors-picks": "true",
        "show-fields": fields,
        "show-tags": "tone",
        "page-size": "20",
      });
      pools[0][1].push(...(r.mostViewed || []));
      pools[1][1].push(...(r.editorsPicks || []));
      pools[2][1].push(...(r.results || []));
    }
    let choice = null;
    for (const [source, list] of pools) {
      choice = (list || []).find(
        (a) =>
          a.type === "article" &&
          (a.tags || []).some((t) => t.id === "tone/news") && // 칼럼·리뷰·퀴즈 제외, 보도 기사만
          !used.has(a.id) &&
          !posted.has(shortUrl(a.webUrl)) && // 이전 게시물에 실린 기사 제외
          now - new Date(a.webPublicationDate).getTime() < MAX_AGE_H * 3600e3
      );
      if (choice) {
        choice._source = source;
        break;
      }
    }
    if (!choice) {
      console.log(`⚠️  ${sec.label}: ${MAX_AGE_H}시간 이내 기사가 없어 건너뜀`);
      continue;
    }
    used.add(choice.id);
    const body = choice.fields?.bodyText || "";
    picked.push({
      section: sec.label,
      section_id: choice.sectionId,
      picked_by: choice._source,
      title: choice.webTitle,
      trail: strip(choice.fields?.trailText),
      published: choice.webPublicationDate,
      url: choice.webUrl,
      byline: choice.fields?.byline || "",
      body: body.slice(0, 6000), // 요약 작성용 참고 자료 (카드에 그대로 옮기지 않음)
    });
    console.log(`✓ ${sec.label} [${choice._source}] ${choice.webTitle}`);
  }

  fs.writeFileSync(OUT, JSON.stringify({ fetched_at: new Date().toISOString(), source: "The Guardian", items: picked }, null, 2));
  console.log(`\n${picked.length}건 → ${path.relative(process.cwd(), OUT)}`);
}

main().catch((e) => {
  console.error("❌", e.message);
  process.exit(1);
});
