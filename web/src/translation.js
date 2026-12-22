// 단락 하나의 번역 칸: 보기 -> 수정 -> 이력(변경 비교, 되돌리기).
import { login } from "./auth.js";
import { db, history, save } from "./data.js";
import { rollbackButton } from "./admin.js";
import { diffWords } from "./diff.js";
import { h } from "./dom.js";
import { explain } from "./messages.js";
import { state, when, who } from "./state.js";

export function translationView(passage, refresh) {
  const box = h("div", { class: "translation" });

  function show() {
    const rev = passage.rev;
    box.replaceChildren(
      rev ? h("p", { class: "body" }, rev.body) : h("p", { class: "empty" }, "아직 번역이 없습니다."),
      rev?.notes ? h("p", { class: "notes" }, rev.notes) : "",
      h("div", { class: "meta" },
        rev && h("span", { class: rev.is_ai ? "badge ai" : "badge" }, who(rev)),
        rev?.created_at && h("time", {}, when(rev.created_at)),
        db && h("button", { onclick: () => (state.user ? edit() : login()) }, rev ? "수정" : "번역하기"),
        db && h("button", { onclick: showHistory }, "이력")),
    );
  }

  function edit(initial = passage.rev, comment = "") {
    const body = h("textarea", { rows: 8, required: true, "aria-label": "번역문" });
    const notes = h("textarea", { rows: 3, "aria-label": "주석" });
    const reason = h("input", { maxlength: 500, placeholder: "무엇을 왜 고쳤는지 (선택)", "aria-label": "수정 이유" });
    body.value = initial?.body ?? "";
    notes.value = initial?.notes ?? "";
    reason.value = comment;
    const submit = h("button", { type: "submit" }, "저장");
    let open = true;
    const close = () => { if (open) { open = false; state.dirty--; } };
    state.dirty++;
    box.replaceChildren(h("form", {
      onsubmit: async (event) => {
        event.preventDefault();
        submit.disabled = true;
        try {
          await save(passage.id, passage.current_revision_id, { body: body.value, notes: notes.value, comment: reason.value });
          close();
          await refresh();
        } catch (error) {
          alert(explain(error, "저장 실패"));
          submit.disabled = false;
        }
      },
    },
      h("label", {}, "번역", body), h("label", {}, "주석", notes), reason,
      h("div", { class: "meta" }, submit, h("button", { type: "button", onclick: () => { close(); show(); } }, "취소"))));
  }

  async function showHistory() {
    try {
      const revisions = await history(passage.id);
      box.replaceChildren(
        h("button", { onclick: show }, "← 현재 번역"),
        h("ol", { class: "history" }, revisions.map((rev, i) => {
          const older = revisions[i + 1];
          return h("li", {},
            h("div", { class: "meta" }, h("span", { class: rev.is_ai ? "badge ai" : "badge" }, who(rev)), h("time", {}, when(rev.created_at))),
            rev.comment && h("p", { class: "comment" }, rev.comment),
            h("p", { class: "body" }, older
              ? diffWords(older.body, rev.body).map((p) => h(p.type === "add" ? "ins" : p.type === "del" ? "del" : "span", {}, p.text))
              : rev.body),
            older && older.notes !== rev.notes && h("p", { class: "notes" }, `주석: ${rev.notes || "(삭제)"}`),
            state.user && rev.id !== passage.current_revision_id && h("button", { onclick: () => edit(rev, `${when(rev.created_at)} ${who(rev)} 판으로 되돌림`) }, "이 판으로 되돌리기"),
            rollbackButton(rev));
        })));
    } catch (error) {
      alert(`이력을 불러오지 못했습니다: ${error.message}`);
    }
  }

  show();
  return box;
}
