#!/usr/bin/env node
/**
 * 인스타그램 카드뉴스 생성기
 *   node generate.js [slides.json] [--out output]
 *   → output/01.png … (원본), output/jpg/01.jpg … (인스타그램 업로드용)
 *
 * 1) slides.json을 읽어 type(cover/body/cta)별 HTML 템플릿에 채움
 * 2) Playwright(Chromium)로 1080x1350 PNG를 output/01.png부터 저장
 * 3) 렌더링된 화면에서 텍스트 넘침을 검수하고, 저장된 PNG를 다시 열어 크기를 확인
 *    문제가 있으면 슬라이드/필드별로 알려주고 종료 코드 1로 끝남
 */
const fs = require("fs");
const path = require("path");
const { pathToFileURL } = require("url");
const { chromium } = require("playwright");

const W = 1080;
const H = 1350;
const SAFE = 96; // templates/base.css 의 --safe 와 같은 값
const ROOT = __dirname;
const TEMPLATE_DIR = path.join(ROOT, "templates");
const BUILD_DIR = path.join(ROOT, ".build");
const TYPES = ["cover", "body", "cta"];

// ---------- 인자 ----------
const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const OUT_DIR = path.resolve(outIdx >= 0 ? args[outIdx + 1] : path.join(ROOT, "output"));
const positional = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--out");
const SLIDES_PATH = path.resolve(positional[0] || path.join(ROOT, "slides.json"));

// ---------- 텍스트 → HTML ----------
const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// **강조** → 메인 컬러 강조, 줄바꿈(\n) → <br>
const rich = (s) =>
  escapeHtml(s ?? "")
    .replace(/\*\*(.+?)\*\*/g, '<span class="hl">$1</span>')
    .replace(/\n/g, "<br>");

function fill(template, data) {
  // {{#key}}...{{/key}} : 값이 비어 있으면 블록 전체 제거
  let html = template.replace(/\{\{#(\w+)\}\}([\s\S]*?)\{\{\/\1\}\}/g, (_, k, inner) =>
    data[k] ? inner : ""
  );
  return html.replace(/\{\{(\w+)\}\}/g, (_, k) => {
    if (!(k in data)) throw new Error(`템플릿 변수 {{${k}}} 에 해당하는 값이 없습니다.`);
    return data[k];
  });
}

function buildData(slide, meta, idx, total) {
  const pad = (n) => String(n).padStart(2, "0");
  const data = {
    brand: escapeHtml(meta.brand ?? ""),
    handle: escapeHtml(meta.handle ?? ""),
    page: pad(idx + 1),
    total: pad(total),
  };
  for (const [k, v] of Object.entries(slide)) {
    if (k === "type") continue;
    data[k] = Array.isArray(v) ? v.map((item) => `<li><span>${rich(item)}</span></li>`).join("") : rich(v);
  }
  // 템플릿에서 쓰는 선택 필드 기본값
  for (const k of ["tag", "subtitle", "kicker", "emoji", "body", "bullets", "source", "button", "follow"]) data[k] ??= "";
  return data;
}

// ---------- 페이지 안 검수 로직 ----------
function inspectInPage({ W, H, SAFE }) {
  const issues = [];
  const tol = 1;
  const fits = [...document.querySelectorAll("[data-fit]")];
  const label = (el) => el.dataset.fit;

  // 1) 박스 내부 넘침 (줄 수 제한/가로 넘침 포함)
  for (const el of fits) {
    const v = el.scrollHeight - el.clientHeight;
    const h = el.scrollWidth - el.clientWidth;
    if (v > tol) issues.push(`[${label(el)}] 세로 넘침 ${v}px (허용 높이 ${el.clientHeight}px, 실제 ${el.scrollHeight}px)`);
    if (h > tol) issues.push(`[${label(el)}] 가로 넘침 ${h}px`);
  }

  // 2) 안전 영역 이탈 + 3) 요소끼리 겹침
  const boxes = [...fits, ...document.querySelectorAll(".footer, .top")].map((el) => ({
    el,
    name: el.dataset.fit || el.className,
    r: el.getBoundingClientRect(),
  }));
  for (const { name, r } of boxes) {
    if (r.left < SAFE - tol || r.top < SAFE - tol || r.right > W - SAFE + tol || r.bottom > H - SAFE + tol)
      issues.push(`[${name}] 안전 여백(${SAFE}px) 밖으로 벗어남 (x ${r.left.toFixed(0)}~${r.right.toFixed(0)}, y ${r.top.toFixed(0)}~${r.bottom.toFixed(0)})`);
  }
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      if (boxes[i].el.contains(boxes[j].el) || boxes[j].el.contains(boxes[i].el)) continue; // 부모-자식은 제외
      const a = boxes[i].r, b = boxes[j].r;
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > tol && oy > tol) issues.push(`[${boxes[i].name}] ↔ [${boxes[j].name}] 영역 겹침 ${oy.toFixed(0)}px`);
    }

  // 4) Pretendard 적용 여부
  const loaded = [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Pretendard" && f.status === "loaded");
  if (!loaded) issues.push("Pretendard 폰트가 로드되지 않음");

  return issues;
}

// PNG 헤더에서 크기 읽기
function pngSize(file) {
  const buf = fs.readFileSync(file);
  if (buf.toString("ascii", 1, 4) !== "PNG") throw new Error("PNG 파일이 아님");
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), bytes: buf.length };
}

async function main() {
  const { meta = {}, slides } = JSON.parse(fs.readFileSync(SLIDES_PATH, "utf8"));
  if (!Array.isArray(slides) || slides.length === 0) throw new Error("slides.json 에 slides 배열이 없습니다.");
  slides.forEach((s, i) => {
    if (!TYPES.includes(s.type)) throw new Error(`${i + 1}번 슬라이드 type "${s.type}" 은 지원하지 않습니다. (${TYPES.join("/")})`);
  });

  const templates = Object.fromEntries(
    TYPES.map((t) => [t, fs.readFileSync(path.join(TEMPLATE_DIR, `${t}.html`), "utf8")])
  );
  const baseTag = `<base href="${pathToFileURL(TEMPLATE_DIR).href}/">`;

  fs.mkdirSync(BUILD_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  // 이전 결과물 정리 (슬라이드 수가 줄었을 때 남는 PNG 방지)
  for (const f of fs.readdirSync(OUT_DIR)) if (/^\d+\.png$/.test(f)) fs.unlinkSync(path.join(OUT_DIR, f));
  for (const f of fs.readdirSync(BUILD_DIR)) fs.unlinkSync(path.join(BUILD_DIR, f));
  const JPG_DIR = path.join(OUT_DIR, "jpg"); // 인스타그램 업로드용 (API는 JPEG만 받음)
  fs.rmSync(JPG_DIR, { recursive: true, force: true });
  fs.mkdirSync(JPG_DIR, { recursive: true });

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });

  const report = [];
  for (let i = 0; i < slides.length; i++) {
    const s = slides[i];
    const name = String(i + 1).padStart(2, "0");
    const html = fill(templates[s.type], buildData(s, meta, i, slides.length)).replace("<head>", `<head>\n${baseTag}`);
    const htmlPath = path.join(BUILD_DIR, `${name}.html`);
    fs.writeFileSync(htmlPath, html);

    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);

    const pngPath = path.join(OUT_DIR, `${name}.png`);
    await page.screenshot({ path: pngPath, clip: { x: 0, y: 0, width: W, height: H } });

    await page.screenshot({ path: path.join(JPG_DIR, `${name}.jpg`), type: "jpeg", quality: 95, clip: { x: 0, y: 0, width: W, height: H } });

    const issues = await page.evaluate(inspectInPage, { W, H, SAFE });

    // 저장된 PNG를 다시 열어 확인
    const { width, height, bytes } = pngSize(pngPath);
    if (width !== W || height !== H) issues.push(`PNG 크기 ${width}x${height} (기대값 ${W}x${H})`);
    if (bytes < 10_000) issues.push(`PNG 용량이 비정상적으로 작음 (${bytes} bytes) — 빈 화면일 수 있음`);

    report.push({ file: path.relative(process.cwd(), pngPath), type: s.type, issues });
  }
  await browser.close();

  // ---------- 결과 출력 ----------
  console.log(`\n카드뉴스 ${report.length}장 생성 → ${path.relative(process.cwd(), OUT_DIR) || "."}/\n`);
  let failed = 0;
  for (const r of report) {
    const ok = r.issues.length === 0;
    if (!ok) failed++;
    console.log(`${ok ? "✅" : "❌"} ${r.file}  (${r.type})`);
    for (const msg of r.issues) console.log(`     - ${msg}`);
  }
  console.log(
    failed
      ? `\n검수 실패: ${failed}장에서 텍스트 넘침/레이아웃 문제가 발견됐습니다. slides.json 문구를 줄여주세요.`
      : `\n검수 통과: 모든 슬라이드에서 텍스트 넘침이 없습니다.`
  );
  process.exitCode = failed ? 1 : 0;
}

main().catch((err) => {
  console.error("오류:", err.message);
  process.exit(2);
});
