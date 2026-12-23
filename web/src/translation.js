// 한 줄(운문 한 행, 산문 한 구절)의 번역 칸: 보기 -> 수정 -> 이력(변경 비교, 되돌리기).
import { login } from "./auth.js";
import { db, history, save, setReviewed } from "./data.js";
import { rollbackButton } from "./admin.js";
import { diffWords } from "./diff.js";
import { h } from "./dom.js";
import { explain } from "./messages.js";
import { canEdit, canReview, state, statusOf, when, who } from "./state.js";

export function translationView(passage, refresh) {
  const box = h("div", { class: "translation" });

  async function review(reviewed) {
    try {
      await setReviewed(passage.current_revision_id, reviewed);
      await refresh();
    } catch (error) {
      alert(explain(error, "검토 표시 실패"));
    }
  }

  // 자기 판은 검토할 수 없다(관리자 제외). DB도 같은 규칙으로 거절한다.
  function reviewButton(rev) {
    if (!state.user || !canReview()) return null;
    if (rev.reviewed_at) return h("button", { onclick: () => review(false) }, "검토 취소");
    if (!state.admin && rev.author?.id === state.user.id) return null;
    return h("button", { onclick: () => review(true) }, "검토 완료");
  }

  function show() {
    const rev = passage.rev;
    box.replaceChildren(
      rev ? h("p", { class: "body" }, rev.body) : h("p", { class: "empty" }, "—"),
      rev?.notes ? h("p", { class: "notes" }, rev.notes) : "",
      h("div", { class: "meta" },
        rev && h("span", { class: statusOf(rev)[1] }, statusOf(rev)[0]),
        rev && !rev.is_ai && h("span", {}, who(rev)),
        rev?.created_at && h("time", {}, when(rev.created_at)),
        rev?.reviewed_at && h("span", {}, `검토: ${rev.reviewer?.display_name ?? rev.reviewer_name ?? "이름 없음"}`),
        // 로그인 전에는 로그인으로 안내하고, 승인 전 계정에는 버튼을 숨긴다.
        db && (!state.user || canEdit()) &&
          h("button", { onclick: () => (state.user ? edit() : login()) }, rev ? "수정" : "번역하기"),
        db && rev && reviewButton(rev),
        db && h("button", { onclick: showHistory }, "이력")),
    );
  }

  function edit(initial = passage.rev, comment = "") {
    const body = h("textarea", { rows: 3, required: true, "aria-label": "번역문" });
    const notes = h("textarea", { rows: 2, "aria-label": "주석" });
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
            h("div", { class: "meta" }, h("span", { class: statusOf(rev)[1] }, statusOf(rev)[0]), h("span", {}, who(rev)),
              h("time", {}, when(rev.created_at)),
              rev.reviewed_at && h("span", {}, `검토: ${rev.reviewer?.display_name ?? rev.reviewer_name ?? "이름 없음"}`)),
            rev.comment && h("p", { class: "comment" }, rev.comment),
            h("p", { class: "body" }, older
              ? diffWords(older.body, rev.body).map((p) => h(p.type === "add" ? "ins" : p.type === "del" ? "del" : "span", {}, p.text))
              : rev.body),
            older && older.notes !== rev.notes && h("p", { class: "notes" }, `주석: ${rev.notes || "(삭제)"}`),
            state.user && canEdit() && rev.id !== passage.current_revision_id && h("button", { onclick: () => edit(rev, `${when(rev.created_at)} ${who(rev)} 판으로 되돌림`) }, "이 판으로 되돌리기"),
            rollbackButton(rev));
        })));
    } catch (error) {
      alert(`이력을 불러오지 못했습니다: ${error.message}`);
    }
  }

  show();
  return box;
}
