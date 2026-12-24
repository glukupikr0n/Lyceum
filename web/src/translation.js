// 한 줄(운문 한 행, 산문 한 구절)의 번역 칸: 보기 -> 수정 -> 이력(변경 비교, 되돌리기).
import { login } from "./auth.js";
import { db, hideRevision, history, save, setReviewed } from "./data.js";
import { rollbackButton } from "./admin.js";
import { diffWords } from "./diff.js";
import { h } from "./dom.js";
import { dropDraft, readDraft, submitOnCtrlEnter, writeDraft } from "./drafts.js";
import { explain } from "./messages.js";
import { canEdit, canReview, state, statusOf, when, who } from "./state.js";

// speaker: 번역 위에 적을 화자 이름 (말이 바뀌는 줄에만).
export function translationView(passage, refresh, speaker = "") {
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
      speaker ? h("b", { class: "speaker" }, speaker) : "",
      rev ? h("p", { class: "body" }, rev.body) : h("p", { class: "empty" }, "—"),
      rev?.notes ? h("p", { class: "notes" }, rev.notes) : "",
      h("div", { class: "meta" },
        rev && h("span", { class: statusOf(rev)[1] }, statusOf(rev)[0]),
        rev && !rev.is_ai && h("span", {}, who(rev)),
        rev?.created_at && h("time", {}, when(rev.created_at)),
        rev?.reviewed_at && h("span", {}, `검토: ${rev.reviewer?.display_name ?? rev.reviewer_name ?? "이름 없음"}`),
        // 로그인 전에는 로그인으로 안내하고, 승인 전 계정에는 버튼을 숨긴다.
        db && (!state.user || canEdit()) &&
          h("button", { onclick: () => (state.user ? edit()
            : confirm("번역하려면 Google로 로그인한 뒤 관리자의 승인을 받아야 합니다. 로그인할까요?") && login()) }, rev ? "수정" : "번역하기"),
        db && rev && reviewButton(rev),
        db && h("button", { onclick: showHistory }, "이력")),
    );
  }

  // draft: 보관해 둔 저장 전 글 (drafts.js).
  function edit(initial = passage.rev, comment = "", draft = null) {
    const body = h("textarea", { rows: 3, required: true, "aria-label": "번역문" });
    const notes = h("textarea", { rows: 2, "aria-label": "주석" });
    const reason = h("input", { maxlength: 500, placeholder: "무엇을 왜 고쳤는지 (선택)", "aria-label": "수정 이유" });
    // defaultValue와 다르면 "저장하지 않은 글"이다 (main.js가 화면을 나갈 때 묻는다).
    body.defaultValue = passage.rev?.body ?? "";
    notes.defaultValue = passage.rev?.notes ?? "";
    body.value = draft?.body ?? initial?.body ?? "";
    notes.value = draft?.notes ?? initial?.notes ?? "";
    reason.value = draft?.comment ?? comment;
    // 글을 쓰기 시작한 때의 판. 그 뒤에 남이 고쳤으면 알려 준다.
    const base = draft ? draft.base : passage.current_revision_id;
    const keep = () => writeDraft(passage.id, { body: body.value, notes: notes.value, comment: reason.value, base });
    const submit = h("button", { type: "submit" }, "저장");
    let open = true;
    const close = () => { if (open) { open = false; state.dirty--; } };
    state.dirty++;
    box.replaceChildren(h("form", {
      oninput: keep,
      onkeydown: submitOnCtrlEnter,
      onsubmit: async (event) => {
        event.preventDefault();
        submit.disabled = true;
        try {
          await save(passage.id, passage.current_revision_id, { body: body.value, notes: notes.value, comment: reason.value });
          dropDraft(passage.id);
          body.defaultValue = body.value;
          notes.defaultValue = notes.value;
          close();
          await refresh();
        } catch (error) {
          alert(explain(error, "저장 실패"));
          submit.disabled = false;
        }
      },
    },
      draft && h("p", { class: "notes", role: "status" }, "저장하지 않았던 글을 되살렸습니다."),
      base !== passage.current_revision_id && h("p", { class: "error" }, `그사이 다른 사람이 고쳤습니다. 지금 번역: ${passage.rev?.body ?? "(없음)"}`),
      h("label", {}, "번역", body), h("label", {}, "주석", notes), reason,
      h("div", { class: "meta" }, submit, h("button", { type: "button", onclick: () => { dropDraft(passage.id); close(); show(); } }, "취소"),
        h("small", {}, "Ctrl+Enter로 저장"))));
    if (draft) keep();
  }

  async function hide(rev, hidden) {
    if (hidden && !confirm("이 판의 번역·주석·수정 이유를 모두에게서 숨깁니다. 같은 내용의 판도 함께 숨깁니다.")) return;
    try {
      await hideRevision(rev.id, hidden);
      await showHistory();
    } catch (error) {
      alert(explain(error, "숨기기 실패"));
    }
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
            h("p", { class: rev.hidden_at ? "empty" : "body" }, older && !rev.hidden_at && !older.hidden_at
              ? diffWords(older.body, rev.body).map((p) => h(p.type === "add" ? "ins" : p.type === "del" ? "del" : "span", {}, p.text))
              : rev.body),
            older && older.notes !== rev.notes && h("p", { class: "notes" }, `주석: ${rev.notes || "(삭제)"}`),
            state.user && canEdit() && !rev.hidden_at && rev.id !== passage.current_revision_id && h("button", { onclick: () => edit(rev, `${when(rev.created_at)} ${who(rev)} 판으로 되돌림`) }, "이 판으로 되돌리기"),
            state.admin && rev.id !== passage.current_revision_id &&
              h("button", { onclick: () => hide(rev, !rev.hidden_at) }, rev.hidden_at ? "다시 보이기" : "이 판 숨기기"),
            rollbackButton(rev));
        })));
    } catch (error) {
      alert(`이력을 불러오지 못했습니다: ${error.message}`);
    }
  }

  show();
  // 보관해 둔 글이 있으면 화면에 붙은 뒤 편집 칸을 다시 연다.
  if (db && state.user && canEdit() && readDraft(passage.id)) {
    setTimeout(() => { if (box.isConnected) edit(passage.rev, "", readDraft(passage.id)); });
  }
  return box;
}
