// 용어·고유명사 표기집. 누구나 읽고, 검토자와 관리자가 고친다. AI 초벌도 이 표기를 따른다.
import { db, deleteGlossary, listGlossary, saveGlossary } from "./data.js";
import { concordanceSection } from "./terms.js";
import { h } from "./dom.js";
import { explain } from "./messages.js";
import { can, state } from "./state.js";

// 주소: #/glossary, 핵심어를 고르면 #/terms/<표제어>
export async function glossaryView(lemma = "") {
  const [terms, found] = await Promise.all([listGlossary(), concordanceSection(lemma)]);
  const editable = Boolean(db && state.user && can("glossary"));
  const lang = h("select", { "aria-label": "언어" }, h("option", { value: "grc" }, "그리스어"), h("option", { value: "lat" }, "라틴어"));
  const term = h("input", { placeholder: "원어", required: true, maxlength: 80, "aria-label": "원어" });
  const korean = h("input", { placeholder: "한국어 표기", required: true, maxlength: 80, "aria-label": "한국어 표기" });
  const note = h("input", { placeholder: "설명 (선택)", maxlength: 300, "aria-label": "설명" });
  const avoid = h("input", { placeholder: "피할 표기 (쉼표로 구분)", maxlength: 300, "aria-label": "피할 표기" });
  const act = async (action) => {
    try {
      await action();
      await state.render();
    } catch (error) {
      alert(explain(error));
    }
  };
  const edit = (t) => {
    lang.value = t.lang;
    term.value = t.term;
    korean.value = t.korean;
    note.value = t.note;
    avoid.value = t.avoid ?? "";
    korean.focus();
  };
  const filter = h("input", { placeholder: "표기집에서 찾기", "aria-label": "표기집에서 찾기" });
  const items = terms.map((t) => h("tr", {},
    h("td", { lang: t.lang }, t.term), h("td", {}, t.korean,
      t.lang === "grc" && h("small", {}, " ", h("a", { href: `#/terms/${encodeURIComponent(t.term)}` }, "나오는 곳"))), h("td", { class: "notes" }, t.note, t.avoid ? h("small", {}, ` 피할 표기: ${t.avoid}`) : ""),
    editable && h("td", {}, h("button", { onclick: () => edit(t) }, "고치기"),
      h("button", { onclick: () => { if (confirm(`${t.term} 항목을 지울까요?`)) act(() => deleteGlossary(t.id)); } }, "삭제"))));
  filter.addEventListener("input", () => items.forEach((row) => {
    row.hidden = !row.textContent.toLowerCase().includes(filter.value.toLowerCase());
  }));
  const table = [h("h2", {}, "표기집"),
    h("p", { class: "lead" }, "인명·지명·용어를 한 가지로 적기 위한 목록입니다. 번역할 때 따라 주세요."),
    h("p", {}, h("a", { href: "#/check" }, "용어 점검 →")),
    editable && h("form", {
      class: "glossary-form",
      onsubmit: (event) => {
        event.preventDefault();
        act(() => saveGlossary(lang.value, term.value, korean.value, note.value, avoid.value));
      },
    }, lang, term, korean, note, avoid, h("button", { type: "submit" }, "저장")),
    filter,
    h("table", { class: "list" }, h("tbody", {}, items))];
  // 표제어를 골라 들어왔으면 그 결과를 먼저 보여 준다.
  return [h("h1", {}, "표기·핵심어"), ...(lemma ? [...found, ...table] : [...table, ...found])];
}
