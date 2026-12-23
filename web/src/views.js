// 화면: 작품 목록, 작품 본문, 최근 수정. (검색·표기집·검토·관리는 각자의 파일) 각 함수는 화면에 넣을 요소 목록을 돌려준다.
import { citeButton, reportButton } from "./actions.js";
import { rollbackButton } from "./admin.js";
import { talkButton } from "./comments.js";
import { allRows, db, PAGE_SIZE, listMarks, listWorks, loadWork, recent } from "./data.js";
import { h, rowLink } from "./dom.js";
import { layout } from "./layout.js";
import { originalText } from "./lexicon.js";
import { canMark, resumeLink, starButton } from "./marks.js";
import { orderedSections, tocBox } from "./sections.js";
import { extras, findRow, meterLine, permalink, toolbar } from "./reading.js";
import { state, statusOf, when, who } from "./state.js";
import { translationView } from "./translation.js";

export async function worksView() {
  const works = await listWorks();
  const group = (lang, label) => {
    const items = works.filter((w) => w.lang === lang);
    return items.length > 0 && h("section", {}, h("h2", {}, label), h("ul", { class: "works" }, items.map((w) =>
      h("li", {}, h("a", { href: `#/w/${encodeURIComponent(w.slug)}` },
        h("strong", {}, w.title_ko), h("span", {}, `${w.author_ko} · `), h("i", { lang: w.lang }, w.title))))));
  };
  return [h("h1", {}, layout.title),
    h("p", { class: "lead" }, layout.lead),
    resumeLink(works),
    group("grc", "Ἑλληνικά — 그리스어"), group("lat", "Latina — 라틴어")];
}

// at: 바로 갈 줄의 ref (고유 링크). 있으면 page 대신 그 줄이 있는 쪽을 연다.
// ← → 키로 앞뒤 쪽. 글을 쓰거나 고르는 중, 단어 분석 창이 열려 있을 때는 아니다.
window.addEventListener("keydown", (event) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.target.closest?.("input, textarea, select") || !document.querySelector("#lexicon").hidden) return;
  if (event.key === "ArrowLeft" || event.key === "ArrowRight") document.querySelector(`.pager a[data-key="${event.key}"]`)?.click();
});

export async function workView(slug, page, at) {
  let target = null;
  if (at) {
    target = findRow((await allRows(slug, { textOnly: true })).rows, at);
    if (target) page = Math.ceil(target.seq / PAGE_SIZE);
  }
  const [{ work, passages, total }, { english, meter }, marks, { rows }] = await Promise.all(
    [loadWork(slug, page), extras(slug), canMark() ? listMarks() : [], allRows(slug, { textOnly: true })]);
  const sections = await orderedSections(slug, rows);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const href = (n) => `#/w/${encodeURIComponent(slug)}/${n}`;
  // data-key: 아래의 ← → 키가 누를 링크.
  const link = (n, label, key) => (n >= 1 && n <= pages ? h("a", { href: href(n), "data-key": key }, label) : h("span"));
  const pick = () => {
    const select = h("select", { "aria-label": "쪽 고르기", onchange: () => { location.hash = href(select.value); } },
      Array.from({ length: pages }, (_, i) => h("option", { value: i + 1 }, `${i + 1} / ${pages} · ${rows[i * PAGE_SIZE]?.ref ?? ""}`)));
    select.value = String(page);
    return select;
  };
  const pager = () => h("div", { class: "pager" }, link(page - 1, "← 앞", "ArrowLeft"), pick(), link(page + 1, "뒤 →", "ArrowRight"));
  const list = h("div", { class: "rows", "data-slug": slug }, passages.map((p) => {
    const article = h("article", { id: `p${p.seq}`, "data-ref": p.ref, class: target?.ref === p.ref ? "line target" : "line" });
    const columns = {
      side: h("div", { class: "side" }, permalink(slug, p.ref), talkButton(p, article), citeButton(work, p), reportButton(p), starButton(slug, p, marks)),
      original: h("div", {}, originalText(p, work), meter?.[p.ref] && meterLine(meter[p.ref])),
      translation: translationView(p, state.render),
    };
    article.append(...[
      ...layout.columns.order.map((id) => columns[id]),
      english?.rows[p.ref] && h("p", { class: "english", lang: "en" }, english.rows[p.ref]),
    ].filter(Boolean));
    return article;
  }));
  return [
    h("h1", {}, work.title_ko),
    h("p", { class: "lead" }, `${work.author_ko} · `, h("i", { lang: work.lang }, `${work.author}, ${work.title}`), " · ",
      /^https?:\/\//.test(work.source_url) ? h("a", { href: work.source_url, rel: "noopener", target: "_blank" }, "원본") : "",
      ` · ${work.license}`, english && ` · 영역: ${english.credit}`),
    at && !target && h("p", { class: "error" }, `${at} 줄을 찾지 못했습니다.`),
    toolbar({ work, passages, list, english, meter }),
    tocBox(slug, rows, sections),
    pager(),
    list,
    pager(),
  ];
}

export async function recentView() {
  if (!db) return [h("p", {}, "DB가 연결되어야 수정 기록을 볼 수 있습니다.")];
  const rows = await recent();
  return [h("h1", {}, "최근 수정"), rows.length === 0 && h("p", {}, "아직 수정이 없습니다."),
    h("ul", { class: "recent" }, rows.map((r) => {
      const { work, ref } = r.passage;
      return h("li", {},
        h("a", { href: rowLink(work.slug, ref) }, `${work.title_ko} ${ref}`),
        h("div", { class: "meta" }, h("span", { class: statusOf(r)[1] }, statusOf(r)[0]), h("span", {}, who(r)),
          h("time", {}, when(r.created_at))),
        r.comment && h("p", { class: "comment" }, r.comment),
        rollbackButton(r));
    }))];
}
