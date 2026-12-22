// 관리자 화면과 "차단 + 전체 롤백" 버튼.
import { listBlocked, rollbackUser, unblock } from "./data.js";
import { h } from "./dom.js";
import { explain } from "./messages.js";
import { state } from "./state.js";

// 미리보기로 건수를 확인받은 뒤 차단 + 롤백한다.
async function rollback(author) {
  try {
    const plan = await rollbackUser(author.id, true);
    const ok = confirm(`${author.display_name} (${author.id})\n이 사용자를 차단하고 수정을 되돌립니다.\n\n` +
      `이전 판으로 복원: ${plan.restored}건\n미번역으로 비움: ${plan.cleared}건\n` +
      `남이 덧고쳐 그대로 두는 단락: ${plan.review.length}건\n\n계속할까요?`);
    if (!ok) return;
    const done = await rollbackUser(author.id, false);
    const list = done.review.map((r) => `${r.work} ${r.ref}`).join("\n");
    alert(`롤백했습니다. 복원 ${done.restored}건, 비움 ${done.cleared}건.` + (list ? `\n\n직접 확인할 단락:\n${list}` : ""));
    await state.render();
  } catch (error) {
    alert(explain(error, "롤백 실패"));
  }
}

export function rollbackButton(rev) {
  return state.admin && !rev.is_ai && rev.author && rev.author.id !== state.user?.id
    && h("button", { class: "danger", onclick: () => rollback(rev.author) }, "차단 + 전체 롤백");
}

export async function adminView() {
  if (!state.admin) return [h("p", {}, "관리자만 볼 수 있습니다.")];
  const blocked = await listBlocked();
  return [h("h1", {}, "차단한 사용자"),
    h("p", { class: "lead" }, "차단을 풀어도 되돌린 번역은 그대로입니다. 필요하면 단락의 이력에서 복원하세요."),
    blocked.length === 0 && h("p", {}, "차단한 사용자가 없습니다."),
    h("ul", { class: "recent" }, blocked.map((b) => h("li", {}, `${b.display_name} `, h("small", {}, b.id), " ",
      h("button", { onclick: async () => {
        try { await unblock(b.id); await state.render(); } catch (error) { alert(explain(error)); }
      } }, "차단 해제"))))];
}
