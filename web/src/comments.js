// 줄별 토론.
import { addComment, db, hideComment, listComments } from "./data.js";
import { h } from "./dom.js";
import { explain } from "./messages.js";
import { canEdit, state, when } from "./state.js";

export function talkButton(passage, article) {
  if (!db) return null;
  let count = passage.talk?.[0]?.count ?? 0;
  const label = () => (count > 0 ? `토론 ${count}` : "토론");
  const button = h("button", { type: "button", class: count > 0 ? "talk has" : "talk", "aria-expanded": "false" }, label());
  let box = null;

  async function show() {
    try {
      const comments = await listComments(passage.id);
      count = comments.length;
      button.textContent = label();
      button.classList.toggle("has", count > 0);
      const input = h("textarea", { rows: 2, maxlength: 2000, required: true, "aria-label": "댓글" });
      const act = async (action) => {
        try {
          await action();
          await show();
        } catch (error) {
          alert(explain(error));
        }
      };
      box.replaceChildren(
        h("ul", { class: "recent" }, comments.map((c) => h("li", {},
          h("div", { class: "meta" }, h("strong", {}, c.author?.display_name ?? "이름 없음"), h("time", {}, when(c.created_at)),
            state.user && (state.admin || c.author_id === state.user.id)
              && h("button", { type: "button", onclick: () => { if (confirm("이 댓글을 지울까요?")) act(() => hideComment(c.id)); } }, "삭제")),
          h("p", { class: "body" }, c.body)))),
        comments.length === 0 ? h("p", { class: "empty" }, "아직 댓글이 없습니다.") : "",
        state.user && canEdit()
          ? h("form", { onsubmit: (event) => { event.preventDefault(); act(() => addComment(passage.id, input.value)); } },
              input, h("button", { type: "submit" }, "댓글 남기기"))
          : h("p", { class: "notes" }, "승인된 사용자만 댓글을 쓸 수 있습니다."));
    } catch (error) {
      alert(explain(error, "토론을 불러오지 못했습니다"));
    }
  }

  button.addEventListener("click", () => {
    if (box) {
      box.remove();
      box = null;
    } else {
      box = h("section", { class: "comments" });
      article.append(box);
      show();
    }
    button.setAttribute("aria-expanded", String(box !== null));
  });
  return button;
}
