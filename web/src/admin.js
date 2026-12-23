// 관리자 화면과 "차단 + 전체 롤백" 버튼.
import { getPromotion, listMembers, listPermissions, setPermission, listReports, resolveReport, rollbackUser, savePromotion, setAdmin, setRole, unblock } from "./data.js";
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

const ROLE_NAMES = { pending: "승인 대기", editor: "기여자", reviewer: "검토자" };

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
  const self = m.id === state.user?.id;
  const grant = (admin, label, question) => h("button", { onclick: () => confirm(question) && change(() => setAdmin(m.id, admin)) }, label);
  const actions = m.is_admin ? [h("span", { class: "badge" }, "관리자"),
      !self && grant(false, "관리자 해제", `${m.display_name} 님의 관리자 권한을 거둘까요?`)]
    : m.is_blocked ? [h("button", { onclick: () => change(() => unblock(m.id)) }, "차단 해제")]
    : [
        m.role === "pending" && roleButton("editor", "기여자로 승인"),
        m.role !== "reviewer" && roleButton("reviewer", "검토자로"),
        m.role === "reviewer" && roleButton("editor", "기여자로"),
        m.role !== "pending" && roleButton("pending", "승인 취소"),
        grant(true, "관리자로 지정", `${m.display_name} (${m.email ?? m.id}) 님을 관리자로 지정할까요?\n` +
          "관리자는 회원 승인·차단, 역할 지정, 작품 관리를 모두 할 수 있습니다."),
        rollbackButton({ is_ai: false, author: m }),
      ];
  return h("li", {},
    h("div", {}, h("strong", {}, m.display_name), ` ${m.email ?? ""}`),
    h("small", {}, `${m.id} · 수정 ${m.edits}건 · 검토 통과 ${m.passed ?? 0}줄`),
    h("div", { class: "meta" }, actions));
}

const PERMS = {
  edit: "번역 고치기",
  comment: "댓글·번역안 쓰기",
  report: "신고하기",
  resource: "읽을거리 추가",
  review: "검토 완료 표시",
  glossary: "표기집 고치기",
  sections: "목차 고치기",
};

// 역할별 권한표. 누르면 바로 저장한다. 권한표를 못 읽으면(schema.sql 적용 전) 숨긴다.
function permissionTable(granted) {
  if (!granted) return null;
  const has = new Set(granted.map((g) => `${g.role}:${g.perm}`));
  const box = (role, perm) => {
    const input = h("input", { type: "checkbox", "aria-label": `${ROLE_NAMES[role]} ${PERMS[perm]}`,
      onchange: async () => {
        input.disabled = true;
        try {
          await setPermission(role, perm, input.checked);
        } catch (error) {
          input.checked = !input.checked;
          alert(explain(error, "저장하지 못했습니다"));
        }
        input.disabled = false;
      } });
    input.checked = has.has(`${role}:${perm}`);
    return h("td", {}, input);
  };
  const always = () => h("td", {}, h("input", { type: "checkbox", checked: true, disabled: true, "aria-label": "관리자는 항상 가능" }));
  return h("section", {}, h("h2", {}, "역할별 권한"),
    h("p", {}, "누르면 바로 저장되고, 이용자가 새로고침하면 화면에 반영됩니다. 승인 대기는 읽기만 합니다. 회원·작품 관리와 차단·롤백은 관리자만 합니다."),
    h("table", { class: "perms" },
      h("thead", {}, h("tr", {}, ["할 수 있는 일", "기여자", "검토자", "관리자"].map((t) => h("th", { scope: "col" }, t)))),
      h("tbody", {}, Object.entries(PERMS).map(([perm, label]) =>
        h("tr", {}, h("th", { scope: "row" }, label), box("editor", perm), box("reviewer", perm), always())))));
}

// 검토자 자동 승격의 기준. 설정을 못 읽으면(schema.sql 적용 전) 칸을 숨긴다.
function promotionForm(after) {
  if (after === null) return null;
  const input = h("input", { type: "number", min: 0, max: 100000, required: true, "aria-label": "승격 기준 줄 수" });
  input.value = after;
  const result = h("p", { class: "notes", role: "status" });
  return h("section", {}, h("h2", {}, "검토자 자동 승격"),
    h("p", {}, "남의 검토를 통과한 줄이 이 수 이상인 기여자는 검토자가 됩니다. 0이면 자동으로 올리지 않습니다. 직접 검토자에서 내린 사람은 다시 올리지 않습니다."),
    h("form", { class: "inline", onsubmit: async (event) => {
      event.preventDefault();
      try {
        const count = await savePromotion(Number(input.value));
        if (!count) { result.textContent = "저장했습니다."; return; }
        alert(`저장했습니다. ${count}명이 검토자가 되었습니다.`);
        await state.render();
      } catch (error) {
        result.textContent = explain(error, "저장하지 못했습니다");
      }
    } }, input, h("button", { type: "submit" }, "저장")), result);
}

export async function adminView() {
  if (!state.admin) return [h("p", {}, "관리자만 볼 수 있습니다.")];
  const [members, reports, works, after, granted] = await Promise.all([listMembers(), listReports(), workRequests(),
    getPromotion().catch(() => null), listPermissions().catch(() => null)]);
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
    permissionTable(granted),
    promotionForm(after),
    group("승인 대기", active.filter((m) => !m.is_admin && m.role === "pending")),
    ...["reviewer", "editor"].map((role) => group(ROLE_NAMES[role], active.filter((m) => !m.is_admin && m.role === role))),
    group("관리자", active.filter((m) => m.is_admin)),
    group("차단", members.filter((m) => m.is_blocked)),
    ...[works, restored].filter(Boolean)];
}
