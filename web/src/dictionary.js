// 사전: 본문에 나온 낱말(그 형태 또는 표제어)을 찾아 분석과 사전 항목을 보인다. 한국어는 표기집에서 찾는다.
// 주소: #/dict[/<낱말>]
import { headwords, listGlossary } from "./data.js";
import { h } from "./dom.js";
import { dictionaries, usages } from "./lexicon.js";
import { fold } from "./search.js";

const key = (text) => fold(text).replace(/\s/g, "");

async function lookup(query) {
  const korean = /[가-힣]/.test(query);
  const lang = /[\u0370-\u03ff\u1f00-\u1fff]/.test(query) ? "grc" : "lat";
  const wanted = key(query);
  const terms = (await listGlossary()).filter((t) => (korean ? t.korean.includes(query) : key(t.term) === wanted));
  const out = [];
  if (terms.length) {
    out.push(h("h2", {}, "표기집"), h("ul", { class: "recent" }, terms.map((t) => h("li", {},
      h("a", { href: `#/dict/${encodeURIComponent(t.term)}`, lang: t.lang }, t.term), ` — ${t.korean}`,
      t.note && h("p", { class: "notes" }, t.note)))));
  }
  if (korean) {
    if (!terms.length) out.push(h("p", {}, "표기집에 없는 말입니다. 그리스어나 라틴어 낱말로 찾아보세요."));
    return out;
  }
  const shard = wanted && await headwords(lang, wanted.codePointAt(0).toString(16));
  const found = Object.entries(shard?.[wanted] ?? {});
  if (!found.length) {
    out.push(h("p", {}, "이 사이트의 본문에 나온 낱말에서는 찾지 못했습니다."));
    return out;
  }
  return out.concat(found.map(([lemma, { forms, entries }], i) => h("section", { class: "headword" },
    h("h2", { lang }, lemma),
    forms.length > 0 && h("p", { class: "notes" }, `${query}: ${forms.slice(0, 6).join(" / ")}`),
    usages(lang, lemma),
    entries.length ? dictionaries(lang, entries, i === 0) : h("p", {}, "연결된 사전 항목이 없습니다."))));
}

export async function dictionaryView(query) {
  const input = h("input", { placeholder: "그리스어·라틴어 낱말(악센트 없이 가능) 또는 한국어", "aria-label": "찾을 낱말", maxlength: 60 });
  input.value = query;
  const form = h("form", {
    class: "jump search",
    onsubmit: (event) => { event.preventDefault(); location.hash = `#/dict/${encodeURIComponent(input.value.trim())}`; },
  }, input, h("button", { type: "submit" }, "찾기"));
  const head = [h("h1", {}, "사전"), form,
    h("p", { class: "notes" }, "본문에 나온 낱말의 형태 분석과 LSJ 등 사전 항목(영어)을 보여 줍니다. 형태(λόγου)로 찾아도 됩니다.")];
  if (!query.trim()) return head;
  return [...head, ...await lookup(query.trim())];
}
