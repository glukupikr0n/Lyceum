// 전문 검색. 원문은 악센트·숨표·대소문자를 무시하고 찾고, 번역은 그대로 찾는다.
import { allRows, listWorks, searchTranslations } from "./data.js";
import { h, refLabel, rowLink } from "./dom.js";

const LIMIT = 100;

export const fold = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  .replace(/ς/g, "σ").replace(/[^\p{L}\p{N}\s]|ʼ/gu, "").replace(/\s+/g, " ").trim();

async function searchOriginal(query, works) {
  const needle = fold(query);
  const found = [];
  if (!needle) return found;
  for (const work of works) {
    for (const row of (await allRows(work.slug, { textOnly: true })).rows) {
      if (fold(row.text).includes(needle)) found.push({ slug: work.slug, ref: row.ref, text: row.text });
      if (found.length >= LIMIT) return found;
    }
  }
  return found;
}

export async function searchView(query) {
  const works = await listWorks();
  const title = new Map(works.map((w) => [w.slug, w.title_ko]));
  const input = h("input", { placeholder: "그리스어·라틴어(악센트 없이 가능) 또는 한국어", "aria-label": "검색어", maxlength: 100 });
  input.value = query;
  const form = h("form", {
    class: "jump search",
    onsubmit: (event) => {
      event.preventDefault();
      location.hash = `#/search/${encodeURIComponent(input.value.trim())}`;
    },
  }, input, h("button", { type: "submit" }, "검색"));
  if (!query) return [h("h1", {}, "검색"), form];

  const korean = /[가-힣]/.test(query);
  const rows = korean ? await searchTranslations(query) : await searchOriginal(query, works);
  return [h("h1", {}, "검색"), form,
    h("p", { class: "lead" }, `${korean ? "번역" : "원문"}에서 ${rows.length}줄${rows.length >= LIMIT ? " (앞의 것만 보임)" : ""}`),
    h("ul", { class: "recent" }, rows.map((r) => h("li", {},
      h("a", { href: rowLink(r.slug, r.ref) }, `${title.get(r.slug) ?? r.slug} ${refLabel(r.ref)}`),
      h("p", { class: korean ? "body" : "original" }, r.text))))];
}
