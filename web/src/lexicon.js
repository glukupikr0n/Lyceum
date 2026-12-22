// 원문의 단어를 누르면 형태 분석과 사전 항목을 옆 창에 보여 준다.
import { dictionaryShard, wordForms } from "./data.js";
import { h } from "./dom.js";

// lexicon.py의 GREEK_WORD / LATIN_WORD와 같은 규칙.
const PATTERNS = {
  grc: /([\u0370-\u03ff\u1f00-\u1fff\u0300-\u036f]+[ʼ’'᾽]?)/u,
  lat: /(\p{L}+)/u,
};
const NAMES = {
  lsj: "Liddell–Scott–Jones (LSJ)", ml: "Middle Liddell", aut: "Autenrieth, Homeric Dictionary",
  as: "Abbott-Smith (New Testament)", ls: "Lewis & Short",
};

export function originalText(passage, work) {
  const parts = passage.text.split(PATTERNS[work.lang] ?? PATTERNS.lat);
  // split의 홀수 번째 조각이 단어다.
  return h("p", { class: "original", lang: work.lang }, parts.map((part, i) =>
    i % 2 ? h("span", {
      class: "w", role: "button", tabindex: 0,
      onclick: () => lookup(work, part),
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); lookup(work, part); } },
    }, part) : part));
}

const panel = document.querySelector("#lexicon");
let ticket = 0;

export function closeLexicon() {
  ticket++;
  panel.hidden = true;
}
window.addEventListener("keydown", (e) => { if (e.key === "Escape") closeLexicon(); });

function external(label, href) {
  return h("a", { href, target: "_blank", rel: "noopener noreferrer" }, label);
}

function links(work, word, lemmas) {
  const lang = work.lang === "grc" ? "greek" : "la";
  return h("p", { class: "links" },
    lemmas.map((lemma) => external(`Logeion: ${lemma}`, `https://logeion.uchicago.edu/${encodeURIComponent(lemma)}`)),
    // Slater(핀다로스)는 저작권 때문에 싣지 않고 원 사이트로 연결한다.
    work.lang === "grc" && external("Perseus에서 보기 (Slater 등)",
      `https://www.perseus.tufts.edu/hopper/resolveform?type=exact&lookup=${encodeURIComponent(word)}&lang=${lang}`));
}

// 긴 항목은 펼칠 때에야 그린다.
function entry(lang, name, key, number, open) {
  const body = h("div", { class: "entry", lang: "en" });
  const details = h("details", { open }, h("summary", {}, NAMES[name] ?? name), body);
  let loaded = false;
  async function load() {
    if (loaded || !details.open) return;
    loaded = true;
    try {
      const blocks = (await dictionaryShard(lang, number))?.[key] ?? [];
      body.replaceChildren(...blocks.map((block) => h("p", { class: `lv${Math.max(0, Math.min(block.level, 5))}` },
        block.n && block.n !== "0" ? h("b", {}, `${block.n.replace(/\.$/, "")}. `) : null,
        block.parts.map(([kind, text]) => (kind ? h("span", { class: `lx-${kind}` }, text) : text)))));
    } catch (error) {
      loaded = false;
      body.replaceChildren(`불러오지 못했습니다: ${error.message}`);
    }
  }
  details.addEventListener("toggle", load);
  load();
  return details;
}

async function lookup(work, word) {
  const mine = ++ticket;
  const content = h("div", {}, h("p", {}, "불러오는 중…"));
  panel.replaceChildren(
    h("div", { class: "lex-head" }, h("h2", { lang: work.lang }, word), h("button", { onclick: closeLexicon }, "닫기")),
    content);
  panel.hidden = false;
  panel.scrollTop = 0;
  try {
    const analyses = (await wordForms(work.slug))?.[word];
    if (mine !== ticket) return;
    if (!analyses?.length) {
      content.replaceChildren(h("p", {}, "분석 결과가 없습니다."), links(work, word, []));
      return;
    }
    const lemmas = new Map();
    for (const a of analyses) {
      if (!lemmas.has(a.lemma)) lemmas.set(a.lemma, { forms: [], entries: new Map() });
      const group = lemmas.get(a.lemma);
      group.forms.push(a);
      for (const [name, key, number] of a.entries) group.entries.set(key, [name, key, number]);
    }
    let first = true;
    content.replaceChildren(
      h("p", { class: "notes" }, "가능한 분석을 모두 보여 줍니다. 이 문맥에서 어느 것인지는 가려 주지 않습니다."),
      ...[...lemmas].map(([lemma, group]) => h("section", {},
        h("h3", { lang: work.lang }, lemma),
        h("ul", {}, group.forms.map((f) => h("li", { lang: "en" },
          [f.pos, f.parse, f.dialect && `(${f.dialect})`].filter(Boolean).join(" · ")))),
        [...group.entries.values()].map(([name, key, number]) => {
          const open = first;
          first = false;
          return entry(work.lang, name, key, number, open);
        }))),
      links(work, word, [...lemmas.keys()]));
  } catch (error) {
    if (mine === ticket) content.replaceChildren(h("p", { class: "error" }, error.message));
  }
}
