// 화면 점검: 빌드한 사이트를 브라우저로 눌러 본다. `npm run smoke`
// 두 번 빌드한다: DB 없는 읽기 전용, 그리고 가짜 Supabase 응답을 붙인 검토자 화면.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { build, preview } from "vite";
import { arrange, parseTags, tagCounts } from "../src/catalog.js";

// 작품 정리: 고친 이름과 순서가 먼저, 정하지 않은 것은 뒤에 원래 차례로.
const listed = arrange(
  [{ slug: "a", author: "A", author_ko: "가", title_ko: "하나" }, { slug: "b", author: "B", author_ko: "나", title_ko: "둘" },
    { slug: "c", author: "B", author_ko: "나", title_ko: "셋" }],
  [{ slug: "c", title_ko: "새 셋", tags: ["윤리"], position: 1 }], [{ author: "B", name_ko: "다", position: 1 }]);
assert.deepEqual(listed.map((w) => [w.slug, w.title_ko, w.author_ko]), [["c", "새 셋", "다"], ["b", "둘", "다"], ["a", "하나", "가"]]);
assert.deepEqual(tagCounts(listed), [["윤리", 1]]);
assert.deepEqual(parseTags(" 윤리, ,논리,윤리 "), ["윤리", "논리"]);

const root = fileURLToPath(new URL("..", import.meta.url));
const out = await mkdtemp(join(tmpdir(), "lykeion-smoke-"));

async function serve(name, env) {
  process.env.VITE_SUPABASE_URL = env.url ?? "";
  process.env.VITE_SUPABASE_ANON_KEY = env.key ?? "";
  const options = { root, logLevel: "error", build: { outDir: join(out, name), emptyOutDir: true } };
  await build(options);
  const server = await preview({ ...options, preview: { port: 0 } });
  return { server, base: `http://localhost:${server.httpServer.address().port}/` };
}

// 글자색과 배경색의 명도 대비(WCAG). 본문은 4.5 이상이어야 읽힌다.
const contrast = (locator) => locator.evaluate((element) => {
  const rgb = (color) => color.match(/[\d.]+/g).map(Number);
  const light = (color) => {
    const [r, g, b] = rgb(color).slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  let under = element;
  while (under && (rgb(getComputedStyle(under).backgroundColor)[3] ?? 1) === 0) under = under.parentElement;
  const [a, b] = [light(getComputedStyle(element).color), light(under ? getComputedStyle(under).backgroundColor : "rgb(255,255,255)")];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
});

async function open(browser, options = {}) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, ...options });
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error.message));
  return page;
}

async function readOnly(browser, base) {
  const page = await open(browser);
  await page.goto(`${base}#/`);
  await page.getByText("원전을 함께 옮깁니다").waitFor();

  await page.goto(`${base}#/w/plato-apologia-socratis`);
  await page.locator("article.line").first().waitFor();
  const size = () => page.evaluate(() => [document.querySelector("header").offsetHeight, document.querySelector(".line .original").offsetHeight]);
  const [header, text] = await size();
  await page.click("#prefs-button");
  await page.getByLabel("아주 넓게").check();
  await page.getByLabel("아주 크게").check();
  await page.getByRole("button", { name: "닫기" }).click();
  const [headerAfter, textAfter] = await size();
  assert.equal(headerAfter, header, "읽기 설정이 상단 배치를 바꿨다");
  assert.ok(textAfter > text, "글자 크기·줄 간격이 본문에 적용되지 않았다");

  await page.goto(`${base}#/search/${encodeURIComponent("σωφροσυνη")}`);
  await page.getByText(/원문에서 100줄/).waitFor({ timeout: 60000 });
  await page.getByRole("button", { name: "더 보기" }).click();
  await page.getByText(/원문에서 200줄/).waitFor({ timeout: 60000 });

  await page.goto(`${base}#/w/no-such-work`);
  await page.getByText("없는 작품입니다").first().waitFor();

  // 사전: 악센트 없이 찾아도 항목이 나온다. 분석 자료는 배포 때 만들므로 여기서는 가짜로 준다.
  await page.route("**/data/lex/dict/grc/3bb.json.gz", (route) => route.fulfill({
    contentType: "application/json", body: JSON.stringify({ "λογου": { "λόγος": { forms: ["남성 속격 단수"], entries: [] } } }),
  }));
  await page.goto(`${base}#/dict/${encodeURIComponent("λογου")}`);
  await page.getByRole("heading", { name: "λόγος" }).waitFor();
  await page.getByText("남성 속격 단수").waitFor();

  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto(`${base}#/`);
    const fits = await page.evaluate(() => {
      const nav = document.querySelector("header nav");
      return nav.scrollWidth <= nav.clientWidth && document.documentElement.scrollWidth <= window.innerWidth;
    });
    assert.ok(fits, `${width}px에서 화면이 옆으로 넘친다`);
  }
  // 작품 정리: 순서를 바꾸는 버튼은 배열과 화면을 함께 옮긴다. 읽기 전용에서는 저장하지 않는다.
  await page.goto(`${base}#/catalog`);
  const names = page.locator(".catalog-author summary strong");
  await names.first().waitFor();
  const [one, two] = [await names.nth(0).textContent(), await names.nth(1).textContent()];
  await page.getByRole("button", { name: `${one} 아래로` }).click();
  assert.deepEqual([await names.nth(0).textContent(), await names.nth(1).textContent()], [two, one]);

  // 표기와 핵심어는 한 화면이다. 예전 핵심어 주소도 여기로 온다.
  await page.goto(`${base}#/terms`);
  await page.getByRole("heading", { name: "표기·핵심어" }).waitFor();
  await page.getByRole("heading", { name: "핵심어", exact: true }).waitFor();
  assert.deepEqual(page.errors, []);
  await page.close();
}

// 가짜 Supabase: 검토자로 로그인한 상태. 줄 두 개짜리 작품 하나.
async function reviewer(browser, base, colorScheme) {
  const page = await open(browser, { colorScheme });
  const calls = [];
  const user = { id: "u1", aud: "authenticated", app_metadata: { provider: "google" }, user_metadata: { full_name: "시험" } };
  await page.addInitScript((u) => localStorage.setItem("sb-sb-auth-token", JSON.stringify({
    access_token: "a.b.c", refresh_token: "r", token_type: "bearer", expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: u,
  })), user);
  const work = { slug: "plato-crito", lang: "grc", title: "Δοκιμή", title_ko: "시험 작품", author: "Πλάτων", author_ko: "플라톤", source_url: "", license: "x" };
  const rows = ["ἔστι γὰρ οἷον ἀρχὴ τῶν ζῴων.", "ἐπιζητοῦμεν δὲ θεωρῆσαι καὶ γνῶναι."].map((text, i) =>
    ({ id: i + 1, ref: `1a#${i + 1}`, seq: i + 1, text, speaker: "", current_revision_id: null, rev: null, talk: [] }));
  await page.route("http://sb.test/**", async (route) => {
    const url = new URL(route.request().url());
    const name = url.pathname.split("/").pop();
    let body = [];
    if (url.pathname.includes("/rpc/")) {
      calls.push([name, route.request().postDataJSON()]);
      body = name === "my_status" ? { role: "reviewer", admin: false, blocked: false, perms: ["edit", "review", "comment"] }
        : name === "badges" ? { pending: 0, reports: 0, review: 0 } : name === "list_line_edits" ? [] : null;
    } else if (name === "works") {
      body = url.search.includes("lines_edited=eq") ? [{ slug: work.slug }]
        : route.request().headers().accept?.includes("pgrst.object") ? work : [work];
    } else if (name === "work_info") body = [{ slug: work.slug, title_ko: "고친 제목", tags: ["대화편"], position: null }];
    else if (name === "work_stats") body = [{ slug: work.slug, total: 2, translated: 1, edited: 0, reviewed: 0, last_at: null, first_empty: "1a#2" }];
    else if (name === "moved_lines") body = url.search.includes("ref=eq.1a%232") ? [{ merged_into: "1a#1" }] : [];
    else if (name === "passages") body = rows;
    else if (name === "user") body = user;
    await route.fulfill({
      status: 200, contentType: "application/json", body: JSON.stringify(body),
      headers: {
        "content-range": `0-1/${Array.isArray(body) ? body.length : 1}`, "access-control-allow-origin": "*",
        "access-control-allow-headers": "*", "access-control-allow-methods": "*", "access-control-expose-headers": "content-range",
      },
    });
  });
  const dialogs = [];
  page.on("dialog", (dialog) => { dialogs.push(dialog.message()); dialog.accept(); });
  return { page, calls, dialogs, base };
}

// 관리자가 고친 제목과 태그가 목록에 보이고, 태그를 누르면 모아 본다. 진행률 그래프도 뜬다.
async function catalogHome(browser, base) {
  const { page } = await reviewer(browser, base, "light");
  await page.goto(`${base}#/tag/${encodeURIComponent("대화편")}`);
  await page.getByRole("link", { name: "고친 제목" }).first().waitFor();
  await page.locator(".donut").waitFor();
  const chip = page.getByRole("button", { name: "대화편 1" });
  assert.equal(await chip.getAttribute("aria-pressed"), "true");
  await chip.click();
  assert.equal(await chip.getAttribute("aria-pressed"), "false");
  assert.deepEqual(page.errors, []);
  await page.close();
}

async function reviewerTools(browser, base, colorScheme) {
  const { page, calls, dialogs } = await reviewer(browser, base, colorScheme);
  await page.goto(`${base}#/w/plato-crito`);
  const first = page.locator("article.line").first();
  const more = first.getByRole("button", { name: "이 줄의 도구" });
  const edit = first.getByRole("button", { name: "줄 고치기" });
  await more.waitFor();
  assert.equal(await edit.isVisible(), false, "도구는 접혀 있어야 한다");

  // 키보드만으로: ⋯ 열기 -> Tab으로 "줄 고치기" -> 낱말 고르기.
  const focused = () => page.evaluate(() => {
    const element = document.activeElement;
    return { text: element.textContent, editor: Boolean(element.closest(".line-edit")), outline: getComputedStyle(element).outlineStyle, opacity: getComputedStyle(element).opacity };
  });
  const tabTo = async (text, inEditor = false) => {
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      const now = await focused();
      if (now.text === text && (!inEditor || now.editor)) return now;
    }
    throw new Error(`Tab으로 "${text}"에 가지 못했다`);
  };
  await more.focus();
  await page.keyboard.press("Enter");
  const onEdit = await tabTo("줄 고치기");
  assert.notEqual(onEdit.outline, "none", "초점 표시가 없다");
  assert.equal(onEdit.opacity, "1", "초점이 간 단추가 보이지 않는다");
  await page.keyboard.press("Enter");
  await first.locator(".line-edit").waitFor();

  for (const [label, locator] of [["도구 단추", edit], ["낱말", first.locator(".words button").first()], ["안내문", first.locator(".line-edit > p.notes")]]) {
    const ratio = await contrast(locator);
    assert.ok(ratio >= 4.5, `${colorScheme} 화면에서 ${label} 대비가 낮다: ${ratio.toFixed(2)}`);
  }

  await tabTo("οἷον", true);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(500);
  assert.deepEqual(calls.find(([name]) => name === "split_line")?.[1], { p_passage: 1, p_head: "ἔστι γὰρ " });
  assert.match(dialogs.at(-1), /이렇게 나눌까요/);

  await more.click();
  await edit.click();
  await first.getByRole("button", { name: "다음 줄과 합치기" }).click();
  await page.waitForTimeout(500);
  assert.deepEqual(calls.find(([name]) => name === "merge_line")?.[1], { p_passage: 1 });

  // 합쳐 없앤 줄의 옛 주소는 앞 줄로 간다.
  await page.goto(`${base}#/w/plato-crito/at/${encodeURIComponent("1a#2")}`);
  await page.locator('article.target[data-ref="1a#1"]').waitFor();
  assert.equal(await page.getByText("줄을 찾지 못했습니다").count(), 0);
  assert.deepEqual(page.errors, []);
  await page.close();
}

const servers = [];
let browser;
try {
  const plain = await serve("plain", {});
  const mocked = await serve("mocked", { url: "http://sb.test", key: "test-key" });
  servers.push(plain.server, mocked.server);
  browser = await chromium.launch();
  await readOnly(browser, plain.base);
  await catalogHome(browser, mocked.base);
  for (const scheme of ["light", "dark"]) await reviewerTools(browser, mocked.base, scheme);
  console.log("SMOKE TESTS PASSED");
} finally {
  await browser?.close();
  for (const server of servers) await server.close();
  await rm(out, { recursive: true, force: true });
}
