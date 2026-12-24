// 전문 검색. 원문은 악센트·숨표·대소문자를 무시하고 찾고, 번역은 그대로 찾는다.
// 낱말 하나를 찾으면 사전 항목(dictionary.js)을 본문 결과 위에 함께 보인다.
// 주소: #/search/<말>[/<범위>]. 범위는 작품 slug 또는 "@저자".
import { allRows, listWorks, searchTranslations } from "./data.js";
import { lookup } from "./dictionary.js";
import { h, refLabel, rowLink } from "./dom.js";

const STEP = 100;   // 한 번에 보이는 결과 수
const PARALLEL = 8; // 한꺼번에 받는 원문 파일 수

export const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/ς/g, "σ").replace(/[^\p{L}\p{N}\s]|ʼ/gu, "").replace(/\s+/g, " ").trim();

// 작품 순서를 지키며 몇 개씩 나눠 받는다. limit을 채우거나 화면을 떠나면 그만둔다.
async function searchOriginal(query, works, limit, progress) {
  const needle = fold(query);
  const found = [];
  if (!needle) return found;
  for (let i = 0; i < works.length && found.length < limit; i += PARALLEL) {
    if (!progress(i)) return found;
    const batch = await Promise.all(works.slice(i, i + PARALLEL).map(async (work) =>
      ({ slug: work.slug, rows: (await allRows(work.slug, { textOnly: true })).rows })));
    for (const { slug, rows } of batch) {
      for (const row of rows) {
        if (fold(row.text).includes(needle)) found.push({ slug, ref: row.ref, text: row.text });
      }
    }
  }
  return found.slice(0, limit);
}

export async function searchView(query, scope = "") {
  const works = await listWorks();
  const title = new Map(works.map((w) => [w.slug, w.title_ko]));
  const authors = [...new Set(works.map((w) => w.author_ko))];
  const within = scope.startsWith("@") ? works.filter((w) => w.author_ko === scope.slice(1))
    : scope ? works.filter((w) => w.slug === scope) : works;

  const input = h("input", { placeholder: "그리스어·라틴어(악센트 없이 가능) 또는 한국어", "aria-label": "검색어", maxlength: 100 });
  input.value = query;
  const where = h("select", { "aria-label": "찾을 범위" }, h("option", { value: "" }, "전체 작품"),
    authors.map((author) => h("optgroup", { label: author }, h("option", { value: `@${author}` }, `${author} 전체`),
      works.filter((w) => w.author_ko === author).map((w) => h("option", { value: w.slug }, w.title_ko)))));
  where.value = scope;
  const address = () => `#/search/${encodeURIComponent(input.value.trim())}${where.value ? `/${encodeURIComponent(where.value)}` : ""}`;
  where.addEventListener("change", () => { if (input.value.trim()) location.hash = address(); });
  const form = h("form", {
    class: "jump search",
    onsubmit: (event) => { event.preventDefault(); location.hash = address(); },
  }, input, where, h("button", { type: "submit" }, "검색"));
  const head = [h("h1", {}, "검색·사전"), form];
  if (!query) {
    return [...head, h("p", { class: "notes" },
      "본문의 원문과 번역을 찾습니다. 낱말 하나를 적으면(악센트 없이 가능) 형태 분석과 LSJ 등 사전 항목(영어), 표기집도 함께 보여 줍니다.")];
  }

  // 사전은 기다리지 않고 따로 채운다. 실패해도 본문 검색은 된다.
  const word = query.trim();
  const dictionary = /\s/.test(word) ? null : h("section", { class: "dictionary", "aria-label": "사전" }, h("p", { class: "lead" }, "사전을 찾는 중…"));
  if (dictionary) {
    lookup(word).then((nodes) => dictionary.replaceChildren(h("h2", {}, "사전"), ...nodes),
      (error) => dictionary.replaceChildren(h("p", { class: "error" }, `사전을 읽지 못했습니다: ${error.message}`)));
  }

  const korean = /[가-힣]/.test(query);
  const status = h("p", { class: "lead", role: "status" }, "찾는 중…");
  const list = h("ul", { class: "recent" });
  const more = h("button", { type: "button", hidden: true }, "더 보기");
  let limit = STEP;
  const run = async () => {
    more.hidden = true;
    // 결과가 화면에 붙기 전에 시작하므로, 주소가 바뀌었는지로 떠났는지를 안다.
    const started = location.hash;
    const here = () => location.hash === started;
    try {
      // 하나 더 받아 뒤에 결과가 더 있는지 안다.
      const rows = korean
        ? await searchTranslations(query, scope ? within.map((w) => w.slug) : null, limit + 1)
        : await searchOriginal(query, within, limit + 1, (done) => {
          if (here()) status.textContent = `찾는 중… ${done}/${within.length}개 작품`;
          return here();
        });
      if (!here()) return;
      const rest = rows.length > limit;
      status.textContent = `${korean ? "번역" : "원문"}에서 ${Math.min(rows.length, limit)}줄${rest ? " (더 있음)" : ""}`;
      list.replaceChildren(...rows.slice(0, limit).map((r) => h("li", {},
        h("a", { href: rowLink(r.slug, r.ref) }, `${title.get(r.slug) ?? r.slug} ${refLabel(r.ref)}`),
        h("p", { class: korean ? "body" : "original" }, r.text))));
      more.hidden = !rest;
    } catch (error) {
      status.textContent = `찾지 못했습니다: ${error.message}`;
    }
  };
  more.addEventListener("click", () => { limit += STEP; status.textContent = "찾는 중…"; run(); });
  run();
  return [...head, dictionary, h("h2", {}, "본문"), status, list, more];
}
