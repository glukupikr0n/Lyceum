// 작품 목차: "이 줄부터 이 제목". 누구나 보고, 검토자·관리자가 작품 화면에서 고친다.
import { db, listSections, saveSection } from "./data.js";
import { h, rowLink } from "./dom.js";
import { explain } from "./messages.js";
import { findRow } from "./reading.js";
import { can, state } from "./state.js";

// 본문 순서대로 [{ref, title, seq}]. 원문에 없는 줄을 가리키는 항목은 뺀다.
export async function orderedSections(slug, rows) {
  const seq = new Map(rows.map((r) => [r.ref, r.seq]));
  return (await listSections(slug)).filter((s) => seq.has(s.ref))
    .map((s) => ({ ...s, seq: seq.get(s.ref) })).sort((a, b) => a.seq - b.seq);
}

export function tocBox(slug, rows, sections) {
  const editable = Boolean(db && state.user && can("sections"));
  if (sections.length === 0 && !editable) return null;
  const save = async (ref, title) => {
    try {
      await saveSection(slug, ref, title);
      await state.render();
    } catch (error) {
      alert(explain(error));
    }
  };
  const ref = h("input", { placeholder: "시작 번호 (예: 24b)", required: true, "aria-label": "시작 번호" });
  const title = h("input", { placeholder: "제목", required: true, maxlength: 100, "aria-label": "목차 제목" });
  return h("details", { class: "toc" },
    h("summary", {}, "목차"),
    h("ul", {}, sections.map((s) => h("li", {}, h("a", { href: rowLink(slug, s.ref) }, s.title), h("small", {}, ` ${s.ref.split("#")[0]}`),
      editable && h("button", { type: "button", class: "talk", onclick: () => { ref.value = s.ref.replace(/#1$/, "").replace("#", "·"); title.value = s.title; title.focus(); } }, "고치기"),
      editable && h("button", { type: "button", class: "talk", onclick: () => { if (confirm(`"${s.title}" 항목을 지울까요?`)) save(s.ref, ""); } }, "삭제")))),
    editable && h("form", {
      class: "inline",
      onsubmit: (event) => {
        event.preventDefault();
        const row = findRow(rows, ref.value);
        if (!row) return alert("그 번호의 줄이 없습니다.");
        save(row.ref, title.value);
      },
    }, ref, title, h("button", { type: "submit" }, "저장")));
}
