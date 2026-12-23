// 원문의 단어를 누르면 형태 분석과 사전 항목을 옆 창에 보여 준다.
import { allRows, concordance, dictionaryShard, wordContext, wordForms } from "./data.js";
import { h, refLabel, rowLink } from "./dom.js";
import { grammarLinks } from "./grammar.js";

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
  // split의 홀수 번째 조각이 단어다. 단락 안 순번으로 문맥 분석을 찾는다.
  return h("p", { class: "original", lang: work.lang }, parts.map((part, i) => {
    if (!(i % 2)) return part;
    const open = () => lookup(work, part, passage.ref, (i - 1) / 2);
    return h("span", {
      class: "w", role: "button", tabindex: 0, onclick: open,
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } },
    }, part);
  }));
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

const parseLine = (a) => [a.pos, a.parse, a.dialect && `(${a.dialect})`].filter(Boolean).join(" · ");

function badge(found) {
  if (found.kind === "gold") return h("span", { class: "badge" }, `사람이 분석 · ${found.source}`);
  if (found.kind === "frequency") {
    return h("span", { class: "badge ai" }, `추정 · 다른 본문에서 ${found.total}회 중 ${found.count}회`);
  }
  return h("span", { class: "badge ai" }, "AI 판별 (검토 전)");
}

// 사전들을 묶음마다 하나씩 그린다. 첫 사전만 펼쳐 둔다.
export function dictionaries(lang, entries, openFirst) {
  return entries.map(([name, key, number], i) => entry(lang, name, key, number, openFirst && i === 0));
}

// 같은 표제어가 나오는 다른 줄. 펼칠 때에야 불러온다.
export function usages(lang, lemma) {
  const body = h("ul", { class: "usages" });
  const details = h("details", {}, h("summary", {}, `다른 용례: ${lemma}`), body);
  let loaded = false;
  details.addEventListener("toggle", async () => {
    if (loaded || !details.open) return;
    loaded = true;
    try {
      const found = (await concordance(lang))?.[lemma];
      if (!found) return body.replaceChildren(h("li", {}, "용례 자료가 없습니다."));
      const texts = new Map();
      for (const slug of new Set(found.rows.map(([s]) => s))) {
        const { work, rows } = await allRows(slug, { textOnly: true });
        texts.set(slug, { title: work.title_ko, rows: new Map(rows.map((r) => [r.ref, r.text])) });
      }
      body.replaceChildren(h("li", { class: "notes" }, `모두 ${found.total}곳` + (found.total > found.rows.length ? ` 중 ${found.rows.length}곳` : "")),
        ...found.rows.map(([slug, ref]) => h("li", {},
          h("a", { href: rowLink(slug, ref), onclick: closeLexicon }, `${texts.get(slug).title} ${refLabel(ref)}`),
          h("span", { lang }, ` ${texts.get(slug).rows.get(ref) ?? ""}`))));
    } catch (error) {
      loaded = false;
      body.replaceChildren(h("li", { class: "error" }, error.message));
    }
  });
  return details;
}

function inContext(work, found) {
  return h("section", { class: "context" },
    h("h3", {}, "이 문맥에서"),
    found.gloss && h("p", { class: "gloss" }, found.gloss, h("small", {}, " — AI 뜻풀이 (검토 전)")),
    found.lemma && [
      h("p", {}, h("strong", { lang: work.lang }, found.lemma), " · ", found.ko),
      h("p", { class: "notes", lang: "en" }, found.parse),
      found.role && h("p", {}, `구문: ${found.role}`,
        found.head && [" (지배어 ", h("span", { lang: work.lang }, found.head), ")"]),
      badge(found),
      grammarLinks(work.lang, found.parse),
      usages(work.lang, found.lemma),
      dictionaries(work.lang, found.entries, true),
    ]);
}

function allAnalyses(work, analyses, openFirst) {
  const lemmas = new Map();
  for (const a of analyses) {
    if (!lemmas.has(a.lemma)) lemmas.set(a.lemma, { forms: [], entries: new Map() });
    const group = lemmas.get(a.lemma);
    group.forms.push(a);
    for (const item of a.entries) group.entries.set(item[1], item);
  }
  return [...lemmas].map(([lemma, group], i) => h("section", {},
    h("h3", { lang: work.lang }, lemma),
    h("ul", {}, group.forms.map((f) => h("li", {}, f.ko, h("small", { lang: "en" }, ` ${parseLine(f)}`)))),
    grammarLinks(work.lang, group.forms.map((f) => f.parse).join(" ")),
    openFirst && usages(work.lang, lemma),
    dictionaries(work.lang, [...group.entries.values()], openFirst && i === 0)));
}

async function lookup(work, word, ref, index) {
  const mine = ++ticket;
  const content = h("div", {}, h("p", {}, "불러오는 중…"));
  panel.replaceChildren(
    h("div", { class: "lex-head" }, h("h2", { lang: work.lang }, word), h("button", { onclick: closeLexicon }, "닫기")),
    content);
  panel.hidden = false;
  panel.scrollTop = 0;
  try {
    const [forms, context] = await Promise.all([wordForms(work.slug), wordContext(work.slug)]);
    if (mine !== ticket) return;
    const analyses = forms?.[word] ?? [];
    const found = context?.[ref]?.[index];
    const lemmas = new Set([found?.lemma, ...analyses.map((a) => a.lemma)].filter(Boolean));
    let others = null;
    if (analyses.length) {
      // 문맥 분석이 있으면 나머지 후보는 접어 둔다.
      others = found?.lemma
        ? h("details", { class: "others" }, h("summary", {}, `가능한 형태 분석 전체 (${analyses.length})`),
            allAnalyses(work, analyses, false))
        : [h("p", { class: "notes" }, "이 단어는 문맥 판별이 없어 가능한 분석을 모두 보여 줍니다."),
            allAnalyses(work, analyses, true)];
    }
    content.replaceChildren(...[
      found && inContext(work, found),
      others,
      !found && !analyses.length && h("p", {}, forms ? "분석 결과가 없습니다." : "낱말 분석 자료가 없습니다."),
      links(work, word, [...lemmas]),
    ].flat(Infinity).filter(Boolean));
  } catch (error) {
    if (mine === ticket) content.replaceChildren(h("p", { class: "error" }, error.message));
  }
}
