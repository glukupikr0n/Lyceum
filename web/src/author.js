// 저자 소개: 글의 [1] 같은 표시가 아래 출처 목록의 번호다.
import { authorNotes, listWorks } from "./data.js";
import { h } from "./dom.js";

export const authorHref = (name) => `#/author/${encodeURIComponent(name)}`;

// 주소의 #은 화면 고르기에 쓰이므로, 각주는 링크 대신 단추로 옮겨 간다.
function jump(id) {
  const target = document.getElementById(id);
  target?.scrollIntoView({ block: "center" });
  target?.focus({ preventScroll: true });
}

function withMarks(text) {
  const seen = new Set();
  return text.split(/\[(\d+)\]/).map((part, i) => {
    if (i % 2 === 0) return part;
    const first = !seen.has(part);
    seen.add(part);
    return h("sup", {}, h("button", { type: "button", class: "fn", "aria-label": `각주 ${part}`,
      ...(first ? { id: `fnref-${part}` } : {}), onclick: () => jump(`fn-${part}`) }, part));
  });
}

export async function authorView(name) {
  const [works, notes] = await Promise.all([listWorks(), authorNotes()]);
  const own = works.filter((w) => w.author_ko === name);
  if (!own.length) return [h("h1", {}, "저자"), h("p", {}, "없는 저자입니다.")];
  const note = Object.hasOwn(notes, name) ? notes[name] : null;
  const refs = note?.refs ?? [];

  return [
    h("h1", {}, name),
    h("p", { class: "lead" }, h("i", { lang: own[0].lang }, own[0].author)),
    note ? note.paragraphs.map((text) => h("p", { class: "bio" }, withMarks(text)))
      : h("p", { class: "notes" }, "아직 소개가 없습니다."),
    refs.length > 0 && h("section", { class: "footnotes" },
      h("h2", {}, "출처"),
      h("ol", {}, refs.map((ref, i) => h("li", { id: `fn-${i + 1}`, tabindex: "-1" },
        h("a", { href: ref.url, target: "_blank", rel: "noopener" }, ref.cite), " ",
        h("button", { type: "button", class: "fn", "aria-label": "본문으로 돌아가기", onclick: () => jump(`fnref-${i + 1}`) }, "↩")))),
      refs.some((r) => r.cite.startsWith("W. Smith"))
        && h("p", { class: "notes" }, "Smith의 인명사전은 19세기 저작이라 연대와 해석이 오늘의 연구와 다를 수 있습니다.")),
    h("section", {}, h("h2", {}, `작품 ${own.length}편`),
      h("ul", { class: "author-works" }, own.map((w) => h("li", {},
        h("a", { href: `#/work/${encodeURIComponent(w.slug)}` }, w.title_ko), " ", h("i", { lang: w.lang }, w.title))))),
  ];
}
