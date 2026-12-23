// 첫 화면: 이어서 읽기·번역할 곳, 작품 찾기, 저자별 묶음과 진행 막대.
import { covers, db, listWorks, progress } from "./data.js";
import { h, refLabel, rowLink } from "./dom.js";
import { layout } from "./layout.js";
import { overall } from "./overall.js";
import { readPlace } from "./marks.js";
import { fold } from "./search.js";
import { canEdit } from "./state.js";
import { coverControls, coverImage, percent, progressBar } from "./work.js";

const OPEN = "lyceum.authors"; // 사용자가 펼치거나 접은 저자 {이름: true|false}
const DEFAULT_OPEN = 3;
const LANGS = { "": "전체", grc: "그리스어", lat: "라틴어" };
const SORTS = { author: "저자순", progress: "번역 진행률순", recent: "최근 수정순" };

// 화면을 다시 그려도 고른 조건을 지킨다.
const view = { query: "", lang: "", sort: "author" };

const savedOpen = () => {
  try {
    const value = JSON.parse(localStorage.getItem(OPEN));
    return value && typeof value === "object" ? value : {};
  } catch {
    return {};
  }
};
const saveOpen = (changes) => localStorage.setItem(OPEN, JSON.stringify({ ...savedOpen(), ...changes }));

function bar(row) {
  if (!row) return null;
  return h("div", { class: "prog" }, progressBar(row),
    h("small", {}, row.translated ? `번역 ${percent(row.translated, row.total)}% · 검토 ${percent(row.reviewed, row.total)}%` : "번역 전"));
}

export async function homeView() {
  // 진행률을 못 읽어도(예: schema.sql을 다시 실행하기 전) 목록은 보여 준다.
  const soft = (promise, fallback) => promise.catch((error) => { console.warn(error.message); return fallback; });
  const [works, done, art] = await Promise.all([listWorks(), soft(progress(), []), soft(covers(), new Map())]);
  const of = new Map(done.map((p) => [p.slug, p]));
  const share = (w) => percent(of.get(w.slug)?.translated, of.get(w.slug)?.total);

  // 이어서 읽기: 읽던 자리. 번역할 곳: 읽던 작품, 진행 중인 작품, 아무 작품 순으로 첫 빈 줄.
  const place = readPlace();
  const reading = place && works.find((w) => w.slug === place.slug);
  const empty = (w) => w && of.get(w.slug)?.first_empty;
  const todo = [reading, ...works.filter((w) => of.get(w.slug)?.translated), ...works].find(empty);
  const quick = [
    reading && h("span", {}, "이어서 읽기: ", h("a", { href: rowLink(place.slug, place.ref) }, `${reading.title_ko} ${refLabel(place.ref)}`)),
    todo && (!db || canEdit()) && h("span", {}, "번역할 곳: ", h("a", { href: rowLink(todo.slug, empty(todo)) }, `${todo.title_ko} ${refLabel(empty(todo))}`)),
  ].filter(Boolean);

  const item = (w, withAuthor) => {
    const href = `#/work/${encodeURIComponent(w.slug)}`;
    return h("li", {},
      h("a", { href, tabindex: -1, "aria-hidden": "true" }, coverImage(w, art.get(w.slug))),
      h("div", { class: "shelf-title" }, h("div", {}, h("a", { href }, w.title_ko), " ", h("i", { lang: w.lang }, w.title),
        withAuthor && h("small", {}, ` · ${w.author_ko}`)), coverControls(w, art.get(w.slug))),
      bar(of.get(w.slug)));
  };

  const list = h("div", {});
  const count = h("small", { role: "status" });

  function draw() {
    const needle = fold(view.query);
    const found = works.filter((w) => (!view.lang || w.lang === view.lang)
      && (!needle || fold(`${w.title_ko} ${w.title} ${w.author_ko} ${w.author}`).includes(needle)));
    count.textContent = `작품 ${found.length}편${done.length ? " · 진한 색: 검토 완료, 옅은 색: 검토 전 번역" : ""}`;
    if (found.length === 0) return list.replaceChildren(h("p", {}, "맞는 작품이 없습니다."));
    if (view.sort !== "author") {
      const key = view.sort === "progress" ? share : (w) => Date.parse(of.get(w.slug)?.last_at ?? "") || 0;
      return list.replaceChildren(h("ul", { class: "shelf" }, [...found].sort((a, b) => key(b) - key(a)).map((w) => item(w, true))));
    }
    const groups = new Map();
    for (const w of [...found].sort((a, b) => a.author_ko.localeCompare(b.author_ko, "ko"))) {
      groups.set(w.author_ko, [...(groups.get(w.author_ko) ?? []), w]);
    }
    // 처음에는 일부만 펼친다: 읽던 저자와 번역 중인 저자부터 몇 명.
    const active = [...groups].sort(([, a], [, b]) => Number(b.includes(reading)) - Number(a.includes(reading))
      || Math.max(...b.map(share)) - Math.max(...a.map(share)));
    const first = new Set(active.slice(0, DEFAULT_OPEN).map(([name]) => name));
    const saved = savedOpen();
    const sections = [...groups].map(([name, items]) => {
      const details = h("details", { class: "author" });
      // 찾는 중에는 모두 펼친다. 이때 접고 펼친 것은 저장하지 않는다.
      details.open = needle ? true : (saved[name] ?? first.has(name));
      details.append(
        h("summary", { onclick: () => { if (!needle) saveOpen({ [name]: !details.open }); } },
          h("strong", {}, name), " ", h("i", { lang: items[0].lang }, items[0].author), h("small", {}, `${items.length}편`)),
        h("ul", { class: "shelf" }, items.map((w) => item(w, false))));
      return details;
    });
    const all = (open) => h("button", { type: "button", class: "talk", onclick: () => {
      for (const details of sections) details.open = open;
      saveOpen(Object.fromEntries([...groups.keys()].map((name) => [name, open])));
    } }, open ? "모두 펼치기" : "모두 접기");
    list.replaceChildren(h("div", { class: "folds" }, all(true), all(false)), ...sections);
  }

  const search = h("input", { type: "search", placeholder: "작품·저자 찾기 (한국어 또는 원어)", "aria-label": "작품·저자 찾기", maxlength: 100,
    oninput: () => { view.query = search.value; draw(); } });
  search.value = view.query;
  const langs = Object.entries(LANGS).map(([id, name]) => {
    const button = h("button", { type: "button", "aria-pressed": String(view.lang === id), onclick: () => {
      view.lang = id;
      for (const other of langs) other.setAttribute("aria-pressed", String(other === button));
      draw();
    } }, name);
    return button;
  });
  const sort = h("select", { "aria-label": "정렬", onchange: () => { view.sort = sort.value; draw(); } },
    Object.entries(SORTS).map(([id, name]) => h("option", { value: id }, name)));
  sort.value = view.sort;
  draw();

  return [h("h1", {}, layout.title), h("p", { class: "lead" }, layout.lead), overall(done),
    quick.length > 0 && h("p", { class: "quick" }, quick),
    h("div", { class: "find" }, search, h("div", { class: "seg", role: "group", "aria-label": "언어" }, langs), sort),
    h("div", { class: "count-line" }, count), list];
}
