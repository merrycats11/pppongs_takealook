#!/usr/bin/env node
/**
 * 생성된 카드뉴스를 인스타그램 캐러셀 게시물로 업로드
 * (Meta 통합 로그인 토큰 → Facebook Graph API: graph.facebook.com)
 *
 *   node publish.js <게시물 폴더> --base-url <이미지 공개 주소의 앞부분> [--dry-run]
 *
 *   <게시물 폴더>  slides.json 과 jpg/01.jpg … 가 들어 있는 폴더 (예: posts/2026-12-08-meeting)
 *   --base-url     그 폴더가 인터넷에 공개되는 주소의 기준점. 저장소 루트 기준 상대 경로가 뒤에 붙음
 *                  예) https://raw.githubusercontent.com/<owner>/<repo>/main
 *                      → …/main/posts/2026-12-08-meeting/jpg/01.jpg
 *   --dry-run      인스타그램에는 올리지 않고, 이미지 주소·캡션만 점검
 *
 * 토큰: 환경변수 IG_ACCESS_TOKEN. 클라우드 세션에서는 프록시가 graph.facebook.com 요청에
 *       저장된 토큰을 자동으로 넣어 주므로 비워 둬도 됨.
 * 계정: autopost.config.json 의 ig_user_id (없으면 토큰에 연결된 첫 인스타 계정을 찾음)
 * 성공하면 history.json 에 기록 (주제 중복 방지용).
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

// 클라우드 프록시 환경이면 Node fetch 가 프록시를 쓰도록 다시 실행
if (process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY) {
  const r = spawnSync(process.execPath, ["--no-warnings", ...process.argv.slice(1)], {
    stdio: "inherit",
    env: { ...process.env, NODE_USE_ENV_PROXY: "1" },
  });
  process.exit(r.status ?? 1);
}

const ROOT = __dirname;
const API = `https://${process.env.IG_API_HOST || "graph.facebook.com"}/${process.env.IG_API_VERSION || "v23.0"}`;
const CONFIG_PATH = path.join(__dirname, "autopost.config.json");
const CONFIG = fs.existsSync(CONFIG_PATH) ? JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) : {};
const MAX_ITEMS = 10;
const MAX_CAPTION = 2200;
const MAX_HASHTAGS = 30;

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const DRY = args.includes("--dry-run");
const postDir = args.find((a, i) => !a.startsWith("--") && !["--base-url"].includes(args[i - 1]));
const baseUrl = (flag("--base-url") || process.env.IMAGE_BASE_URL || "").replace(/\/+$/, "");

function fail(msg) {
  console.error(`❌ ${msg}`);
  process.exit(1);
}

async function api(method, endpoint, params = {}) {
  const url = new URL(`${API}/${endpoint}`);
  const body = new URLSearchParams(params);
  if (method === "GET") body.forEach((v, k) => url.searchParams.set(k, v));
  const token = process.env.IG_ACCESS_TOKEN || "proxy-injected"; // 프록시가 실제 토큰으로 교체
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}` },
    body: method === "GET" ? undefined : body,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const e = json.error || {};
    throw new Error(`${method} ${endpoint} 실패 (HTTP ${res.status}) ${e.message || ""} ${e.error_user_msg || ""}`.trim());
  }
  return json;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFinished(containerId, label) {
  for (let i = 0; i < 30; i++) {
    const { status_code } = await api("GET", containerId, { fields: "status_code" });
    if (status_code === "FINISHED") return;
    if (status_code === "ERROR" || status_code === "EXPIRED") throw new Error(`${label} 처리 실패: ${status_code}`);
    await sleep(3000);
  }
  throw new Error(`${label} 처리 시간이 초과됐습니다.`);
}

async function main() {
  if (!postDir) fail("게시물 폴더를 지정하세요. 예) node publish.js posts/2026-12-08-meeting --base-url …");
  if (!baseUrl) fail("--base-url (또는 IMAGE_BASE_URL) 이 필요합니다. 인스타그램은 공개 주소의 이미지만 가져갑니다.");

  const dir = path.resolve(postDir);
  const { caption = "", hashtags: rawTags = [], slides = [] } = JSON.parse(fs.readFileSync(path.join(dir, "slides.json"), "utf8"));
  const hashtags = [...new Set(rawTags.map((t) => String(t).replace(/^#/, "").replace(/\s+/g, "")).filter(Boolean))]; // 중복·공백 제거
  const jpgs = fs.readdirSync(path.join(dir, "jpg")).filter((f) => /^\d+\.jpg$/.test(f)).sort();

  // ---- 사전 점검 ----
  if (jpgs.length !== slides.length) fail(`이미지 ${jpgs.length}장과 슬라이드 ${slides.length}장 수가 다릅니다. generate.js 를 다시 실행하세요.`);
  if (jpgs.length < 2 || jpgs.length > MAX_ITEMS) fail(`캐러셀은 2~${MAX_ITEMS}장이어야 합니다. (현재 ${jpgs.length}장)`);
  if (hashtags.length > MAX_HASHTAGS) fail(`해시태그는 ${MAX_HASHTAGS}개까지입니다.`);
  const fullCaption = [caption.trim(), hashtags.map((t) => `#${String(t).replace(/^#/, "")}`).join(" ")]
    .filter(Boolean)
    .join("\n\n");
  if (fullCaption.length > MAX_CAPTION) fail(`캡션이 ${MAX_CAPTION}자를 넘습니다.`);

  const rel = path.relative(ROOT, dir).split(path.sep).map(encodeURIComponent).join("/");
  const urls = jpgs.map((f) => `${baseUrl}/${rel}/jpg/${f}`);

  console.log(`게시물: ${rel} (${urls.length}장)`);
  for (const u of urls) {
    const r = await fetch(u, { method: "HEAD" });
    const type = r.headers.get("content-type") || "";
    if (!r.ok) fail(`이미지가 공개 주소에서 열리지 않습니다 (HTTP ${r.status}): ${u}\n   → 이미지를 커밋·푸시했는지, 저장소가 공개인지 확인하세요.`);
    if (!/image\/jpe?g/.test(type)) fail(`JPEG 가 아닌 응답입니다 (${type}): ${u}`);
    console.log(`  ✓ ${u}`);
  }
  console.log(`\n--- 캡션 ---\n${fullCaption}\n------------`);

  if (DRY) {
    console.log("\n[시험 실행] 점검만 하고 인스타그램에는 올리지 않았습니다.");
    return;
  }

  // ---- 업로드 ----
  let igId = process.env.IG_USER_ID || CONFIG.ig_user_id;
  if (!igId) {
    const { data = [] } = await api("GET", "me/assigned_instagram_accounts");
    if (!data[0]) throw new Error("토큰에 연결된 인스타그램 계정을 찾지 못했습니다.");
    igId = data[0].id;
  }
  const me = await api("GET", igId, { fields: "username" });
  console.log(`\n@${me.username} 계정에 업로드합니다.`);

  const children = [];
  for (const [i, image_url] of urls.entries()) {
    const { id } = await api("POST", `${igId}/media`, { image_url, is_carousel_item: "true" });
    children.push(id);
    console.log(`  이미지 ${i + 1}/${urls.length} 등록`);
  }
  for (const [i, id] of children.entries()) await waitFinished(id, `이미지 ${i + 1}`);

  const carousel = await api("POST", `${igId}/media`, {
    media_type: "CAROUSEL",
    children: children.join(","),
    caption: fullCaption,
  });
  await waitFinished(carousel.id, "캐러셀");

  // 상태가 FINISHED여도 잠시 "not ready"가 나는 경우가 있어, 그 오류에 한해 잠깐 기다렸다 다시 시도 (게시 전 단계라 중복 게시 위험 없음)
  let mediaId;
  for (let i = 1; ; i++) {
    try {
      ({ id: mediaId } = await api("POST", `${igId}/media_publish`, { creation_id: carousel.id }));
      break;
    } catch (e) {
      if (i >= 6 || !/not ready|not available/i.test(e.message)) throw e;
      console.log(`  아직 게시 준비 중 — 15초 후 다시 시도 (${i}/5)`);
      await sleep(15000);
    }
  }
  const { permalink } = await api("GET", mediaId, { fields: "permalink" }).catch(() => ({}));
  console.log(`\n✅ 게시 완료: ${permalink || mediaId}`);

  // ---- 기록 ----
  const histPath = path.join(ROOT, "history.json");
  const history = fs.existsSync(histPath) ? JSON.parse(fs.readFileSync(histPath, "utf8")) : [];
  const cover = slides.find((s) => s.type === "cover") || {};
  history.push({
    date: new Date().toISOString(),
    topic: String(cover.title || "").replace(/\*\*|\n/g, (m) => (m === "\n" ? " " : "")),
    dir: rel,
    media_id: mediaId,
    permalink: permalink || null,
  });
  fs.writeFileSync(histPath, JSON.stringify(history, null, 2) + "\n");
}

main().catch((e) => fail(e.message));
