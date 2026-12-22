// 화면 세 개: 작품 목록, 작품 본문, 최근 수정. 각 함수는 화면에 넣을 요소 목록을 돌려준다.
import { rollbackButton } from "./admin.js";
import { db, PAGE_SIZE, listWorks, loadWork, recent } from "./data.js";
import { h } from "./dom.js";
import { originalText } from "./lexicon.js";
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
  return [h("h1", {}, "원전을 함께 옮깁니다"),
    h("p", { class: "lead" }, "AI가 만든 초벌 번역을 누구나 읽고, 로그인하면 고칠 수 있습니다. 모든 수정은 이름과 함께 남습니다."),
    group("grc", "Ἑλληνικά — 그리스어"), group("lat", "Latina — 라틴어")];
}

export async function workView(slug, page) {
  const { work, passages, total } = await loadWork(slug, page);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const link = (n, label) => (n >= 1 && n <= pages ? h("a", { href: `#/w/${encodeURIComponent(slug)}/${n}` }, label) : h("span"));
  const pager = () => h("div", { class: "pager" }, link(page - 1, "← 앞"), h("span", {}, `${page} / ${pages}`), link(page + 1, "뒤 →"));
  return [
    h("h1", {}, work.title_ko),
    h("p", { class: "lead" }, `${work.author_ko} · `, h("i", { lang: work.lang }, `${work.author}, ${work.title}`), " · ",
      /^https?:\/\//.test(work.source_url) ? h("a", { href: work.source_url, rel: "noopener", target: "_blank" }, "원본") : "",
      ` · ${work.license}`),
    pager(),
    passages.map((p) => h("article", { id: `p${p.seq}`, class: "line" },
      h("span", { class: "ref" }, p.ref),
      originalText(p, work),
      translationView(p, state.render))),
    pager(),
  ];
}

export async function recentView() {
  if (!db) return [h("p", {}, "DB가 연결되어야 수정 기록을 볼 수 있습니다.")];
  const rows = await recent();
  return [h("h1", {}, "최근 수정"), rows.length === 0 && h("p", {}, "아직 수정이 없습니다."),
    h("ul", { class: "recent" }, rows.map((r) => {
      const { work, ref, seq } = r.passage;
      return h("li", {},
        h("a", { href: `#/w/${encodeURIComponent(work.slug)}/${Math.ceil(seq / PAGE_SIZE)}` }, `${work.title_ko} ${ref}`),
        h("div", { class: "meta" }, h("span", { class: statusOf(r)[1] }, statusOf(r)[0]), h("span", {}, who(r)),
          h("time", {}, when(r.created_at))),
        r.comment && h("p", { class: "comment" }, r.comment),
        rollbackButton(r));
    }))];
}
