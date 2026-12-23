// 마이페이지: 내 계정 정보, 표시 이름 바꾸기, 내 기록으로 가는 길.
import { renderAuth } from "./auth.js";
import { db, deleteAccount, myLines, setDisplayName } from "./data.js";
import { h } from "./dom.js";
import { explain } from "./messages.js";
import { displayName, state, when } from "./state.js";

const ROLES = { pending: "승인 대기 (읽기)", editor: "기여자", reviewer: "검토자" };

function nameForm() {
  const input = h("input", { required: true, minlength: 2, maxlength: 30, "aria-label": "표시 이름" });
  input.value = displayName();
  const submit = h("button", { type: "submit" }, "이름 바꾸기");
  const result = h("p", { class: "notes", role: "status" });
  return h("form", {
    onsubmit: async (event) => {
      event.preventDefault();
      submit.disabled = true;
      try {
        state.name = await setDisplayName(input.value);
        input.value = state.name;
        renderAuth();
        result.textContent = "바꿨습니다.";
      } catch (error) {
        // 함수가 없으면 schema.sql을 다시 실행하지 않은 DB다.
        result.textContent = error.message.includes("set_display_name")
          ? "아직 이 기능을 쓸 수 없습니다. 관리자가 DB를 업데이트해야 합니다."
          : explain(error, "바꾸지 못했습니다");
      }
      submit.disabled = false;
    },
  }, h("div", { class: "inline" }, input, submit), result);
}

function leave() {
  const result = h("p", { class: "notes", role: "status" });
  return h("details", {}, h("summary", {}, "탈퇴하기"),
    h("p", {}, "로그인 계정과 이메일, 책갈피를 지우고 이름을 \"탈퇴한 사용자\"로 바꿉니다. 함께 만든 번역과 댓글은 남으며, 되돌릴 수 없습니다. 이미 만든 백업의 과거 기록에는 옛 이름이 남을 수 있습니다."),
    h("button", { type: "button", class: "danger", onclick: async () => {
      if (prompt("탈퇴하려면 '탈퇴'라고 적으세요.")?.trim() !== "탈퇴") return;
      try {
        await deleteAccount();
        await db.auth.signOut({ scope: "local" }); // 계정이 이미 없으므로 이 브라우저의 로그인만 지운다
        location.hash = "#/";
        alert("탈퇴했습니다.");
      } catch (error) {
        result.textContent = explain(error, "탈퇴하지 못했습니다");
      }
    } }, "탈퇴"), result);
}

export async function meView() {
  if (!db || !state.user) return [h("h1", {}, "마이페이지"), h("p", {}, "로그인하면 볼 수 있습니다.")];
  const lines = await myLines();
  const count = (key) => lines.filter((l) => l.state === key).length;
  const row = (label, value) => value && [h("dt", {}, label), h("dd", {}, value)];
  return [h("h1", {}, "마이페이지"),
    h("h2", {}, "표시 이름"),
    h("p", { class: "lead" }, "번역 이력과 댓글에 모두에게 보이는 이름입니다. 바꾸면 이전에 쓴 글에도 새 이름이 보입니다."),
    nameForm(),
    h("h2", {}, "계정"),
    h("dl", { class: "account" },
      row("이메일", state.user.email && `${state.user.email} (다른 이용자에게는 보이지 않습니다)`),
      row("역할", state.blocked ? "수정 제한" : state.admin ? "관리자" : ROLES[state.role]),
      row("가입", when(state.since)),
      !state.admin && state.role === "editor" && state.need > 0
        && row("검토자 승격", `검토를 통과한 줄 ${state.passed} / ${state.need}`)),
    h("h2", {}, "내 활동"),
    h("p", {}, `고친 줄 ${lines.length}개 · 검토 대기 ${count("waiting")} · 검토 완료 ${count("done")} · 남이 다시 고침 ${count("changed")}`),
    h("p", { class: "links" }, h("a", { href: "#/mine" }, "내 기여"), h("a", { href: "#/marks" }, "책갈피"),
      h("a", { href: "#/inbox" }, "알림"), h("a", { href: "./privacy.html" }, "개인정보 안내")),
    leave()];
}
