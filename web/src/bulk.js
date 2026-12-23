// 여러 줄 편집: 문장이 행을 넘어갈 때 앞뒤 줄을 한 화면에서 고친다.
// 저장은 줄마다 save_translation을 부른다. 권한·충돌·횟수 제한 검사는 줄마다 DB가 한다.
import { save } from "./data.js";
import { h, refLabel } from "./dom.js";
import { submitOnCtrlEnter } from "./drafts.js";
import { explain } from "./messages.js";
import { state } from "./state.js";

export function bulkEditor(list, passages, work) {
  if (list.previousElementSibling?.classList.contains("bulk")) return;
  const start = h("select", { "aria-label": "시작 줄" }, passages.map((p, i) => h("option", { value: i }, refLabel(p.ref))));
  const count = h("select", { "aria-label": "줄 수" }, [5, 10, 20].map((n) => h("option", { value: n }, `${n}줄`)));
  const rows = h("div");
  const reason = h("input", { maxlength: 500, placeholder: "무엇을 왜 고쳤는지 (선택)", "aria-label": "수정 이유" });
  const submit = h("button", { type: "submit" }, "바뀐 줄 저장");
  let fields = [];
  state.dirty++;

  const changed = () => fields.filter(({ passage, input }) => input.value.trim() && input.value !== (passage.rev?.body ?? ""));
  const show = () => {
    const from = Number(start.value);
    fields = passages.slice(from, from + Number(count.value)).map((passage) => {
      const input = h("textarea", { rows: 2, "aria-label": `${refLabel(passage.ref)} 번역` });
      input.defaultValue = passage.rev?.body ?? "";
      return { passage, input };
    });
    rows.replaceChildren(...fields.map(({ passage, input }) => h("div", { class: "bulk-row" },
      h("span", { class: "ref" }, refLabel(passage.ref)), h("p", { class: "original", lang: work.lang }, passage.text), input)));
  };
  let shown = [start.value, count.value];
  const reshow = () => {
    if (changed().length > 0 && !confirm("저장하지 않은 수정이 사라집니다. 계속할까요?")) {
      [start.value, count.value] = shown;
      return;
    }
    shown = [start.value, count.value];
    show();
  };
  start.addEventListener("change", reshow);
  count.addEventListener("change", reshow);

  const close = async () => {
    state.dirty--;
    form.remove();
    list.hidden = false;
    await state.render();
  };
  const form = h("form", {
    class: "bulk",
    onkeydown: submitOnCtrlEnter,
    onsubmit: async (event) => {
      event.preventDefault();
      submit.disabled = true;
      const failed = [];
      for (const { passage, input } of changed()) {
        try {
          const id = await save(passage.id, passage.current_revision_id,
            { body: input.value, notes: passage.rev?.notes ?? "", comment: reason.value });
          passage.current_revision_id = id;
          passage.rev = { ...passage.rev, body: input.value };
          input.defaultValue = input.value;
        } catch (error) {
          failed.push(`${refLabel(passage.ref)}: ${explain(error, "저장 실패")}`);
        }
      }
      submit.disabled = false;
      // 실패한 줄이 있으면 글을 잃지 않도록 창을 닫지 않는다.
      if (failed.length > 0) return alert(failed.join("\n"));
      await close();
    },
  },
    h("div", { class: "toolbar" }, h("strong", {}, "여러 줄 편집"), start, count),
    rows, reason,
    h("div", { class: "toolbar" }, submit, h("button", { type: "button", onclick: () => {
      if (changed().length === 0 || confirm("저장하지 않은 수정을 버릴까요?")) close();
    } }, "닫기")));
  show();
  list.hidden = true;
  list.before(form);
}
