// 줄별 주석·번역안·토론. 모두 comments 테이블의 kind로 구분한다.
import { addComment, adoptProposal, db, hideComment, listComments } from "./data.js";
import { h } from "./dom.js";
import { explain } from "./messages.js";
import { can, canEdit, canReview, state, when } from "./state.js";

export const KINDS = { talk: "토론", grammar: "문법 주석", history: "역사 주석", philosophy: "철학 주석", proposal: "번역안" };
const ORDER = ["grammar", "history", "philosophy", "proposal", "talk"];

export function talkButton(passage, article) {
  if (!db) return null;
  let count = passage.talk?.[0]?.count ?? 0;
  const label = () => (count > 0 ? `주석·토론 ${count}` : "주석·토론");
  const button = h("button", { type: "button", class: count > 0 ? "talk has" : "talk", "aria-expanded": "false" }, label());
  let box = null;

  const act = async (action, after = show) => {
    try {
      await action();
      await after();
    } catch (error) {
      alert(explain(error));
    }
  };

  function item(c) {
    const mine = state.user && (state.admin || c.author_id === state.user.id);
    return h("li", {},
      h("div", { class: "meta" }, h("span", { class: "kind" }, KINDS[c.kind]),
        h("strong", {}, c.author?.display_name ?? c.author_name ?? "이름 없음"), h("time", {}, when(c.created_at)),
        c.kind === "proposal" && state.user && canReview() && canEdit()
          && h("button", { type: "button", onclick: () => { if (confirm("이 번역안을 현재 번역으로 채택할까요?")) act(() => adoptProposal(c.id, passage.current_revision_id), state.render); } }, "채택"),
        mine && h("button", { type: "button", onclick: () => { if (confirm("이 글을 지울까요?")) act(() => hideComment(c.id)); } }, "삭제")),
      h("p", { class: "body" }, c.body),
      c.source && h("p", { class: "notes" }, `출처: ${c.source}`));
  }

  function form() {
    const kind = h("select", { "aria-label": "종류" }, Object.entries(KINDS).map(([value, name]) => h("option", { value }, name)));
    kind.value = "talk";
    const input = h("textarea", { rows: 2, maxlength: 2000, required: true, "aria-label": "내용" });
    const source = h("input", { maxlength: 300, placeholder: "출처 (예: Smyth §1551, Burnet 1924)", "aria-label": "출처", hidden: true });
    kind.addEventListener("change", () => { source.hidden = !["grammar", "history", "philosophy"].includes(kind.value); });
    return h("form", { onsubmit: (event) => { event.preventDefault(); act(() => addComment(passage.id, input.value, kind.value, source.hidden ? "" : source.value)); } },
      kind, input, source, h("button", { type: "submit" }, "남기기"));
  }

  async function show() {
    try {
      const comments = await listComments(passage.id);
      comments.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.id - b.id);
      count = comments.length;
      button.textContent = label();
      button.classList.toggle("has", count > 0);
      box.replaceChildren(
        h("ul", { class: "recent" }, comments.map(item)),
        comments.length === 0 ? h("p", { class: "empty" }, "아직 주석이나 댓글이 없습니다.") : "",
        state.user && can("comment") ? form() : h("p", { class: "notes" }, "댓글 권한이 있는 사용자만 쓸 수 있습니다."));
    } catch (error) {
      alert(explain(error, "불러오지 못했습니다"));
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
