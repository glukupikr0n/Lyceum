// 관리자 화면과 "차단 + 전체 롤백" 버튼.
import { listMembers, listReports, resolveReport, rollbackUser, setRole, unblock } from "./data.js";
import { restoredLinks, workRequests } from "./admin-extra.js";
import { h, refLabel, rowLink } from "./dom.js";
import { explain } from "./messages.js";
import { state, when } from "./state.js";

// 미리보기로 건수를 확인받은 뒤 차단 + 롤백한다.
async function rollback(author) {
  try {
    const plan = await rollbackUser(author.id, true);
    const ok = confirm(`${author.display_name} (${author.id})\n이 사용자를 차단하고 수정을 되돌립니다.\n\n` +
      `이전 판으로 복원: ${plan.restored}건\n미번역으로 비움: ${plan.cleared}건\n` +
      `남이 덧고쳐 그대로 두는 단락: ${plan.review.length}건\n숨길 댓글: ${plan.comments}건\n숨길 읽을거리: ${plan.resources}건\n` +
      `직접 확인할 표기집 항목: ${plan.glossary.join(", ") || "없음"}\n\n계속할까요?`);
    if (!ok) return;
    const done = await rollbackUser(author.id, false);
    const list = done.review.map((r) => `${r.work} ${refLabel(r.ref)}`).join("\n");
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

const ROLE_NAMES = { pending: "승인 대기", editor: "편집자", reviewer: "검토자" };

async function change(action) {
  try {
    await action();
    await state.render();
  } catch (error) {
    alert(explain(error));
  }
}

function memberRow(m) {
  const roleButton = (role, label) => h("button", { onclick: () => change(() => setRole(m.id, role)) }, label);
  const actions = m.is_admin ? [h("span", { class: "badge" }, "관리자")]
    : m.is_blocked ? [h("button", { onclick: () => change(() => unblock(m.id)) }, "차단 해제")]
    : [
        m.role === "pending" && roleButton("editor", "편집자로 승인"),
        m.role !== "reviewer" && roleButton("reviewer", "검토자로"),
        m.role === "reviewer" && roleButton("editor", "편집자로"),
        m.role !== "pending" && roleButton("pending", "승인 취소"),
        rollbackButton({ is_ai: false, author: m }),
      ];
  return h("li", {},
    h("div", {}, h("strong", {}, m.display_name), ` ${m.email ?? ""}`),
    h("small", {}, `${m.id} · 수정 ${m.edits}건`),
    h("div", { class: "meta" }, actions));
}

export async function adminView() {
  if (!state.admin) return [h("p", {}, "관리자만 볼 수 있습니다.")];
  const [members, reports, works] = await Promise.all([listMembers(), listReports(), workRequests()]);
  const restored = await restoredLinks(members);
  const reported = h("section", {}, h("h2", {}, `신고 (${reports.length})`),
    reports.length === 0 ? h("p", {}, "없습니다.") : h("ul", { class: "recent" }, reports.map((r) => h("li", {},
      h("div", { class: "meta" }, h("a", { href: rowLink(r.work_slug, r.ref) }, refLabel(r.ref)), h("span", {}, r.reporter), h("time", {}, when(r.created_at)),
        h("button", { onclick: () => change(() => resolveReport(r.id)) }, "처리됨")),
      h("p", { class: "body" }, r.reason)))));
  const group = (title, rows) => h("section", {}, h("h2", {}, `${title} (${rows.length})`),
    rows.length === 0 ? h("p", {}, "없습니다.") : h("ul", { class: "recent" }, rows.map(memberRow)));
  const active = members.filter((m) => !m.is_blocked);
  return [h("h1", {}, "관리"),
    h("p", { class: "lead" }, "이름은 누구나 바꿀 수 있으니 이메일을 보고 승인하세요. 차단을 풀면 승인 대기 상태가 됩니다."),
    reported,
    group("승인 대기", active.filter((m) => !m.is_admin && m.role === "pending")),
    ...["reviewer", "editor"].map((role) => group(ROLE_NAMES[role], active.filter((m) => !m.is_admin && m.role === role))),
    group("관리자", active.filter((m) => m.is_admin)),
    group("차단", members.filter((m) => m.is_blocked)),
    ...[works, restored].filter(Boolean)];
}
