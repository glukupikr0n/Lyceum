// 시작점: 주소(#/...)에 따라 화면을 고르고, 로그인 상태를 반영한다.
//   views.js 목록·본문·최근 | translation.js 번역 칸 | lexicon.js 단어 분석
//   admin.js 차단·롤백      | auth.js 로그인         | data.js DB와 파일 접근
import { adminView } from "./admin.js";
import { renderAuth } from "./auth.js";
import { db, ensureProfile, myStatus } from "./data.js";
import { h } from "./dom.js";
import { closeLexicon } from "./lexicon.js";
import { canEdit, state } from "./state.js";
import { recentView, workView, worksView } from "./views.js";

// 다른 사이트가 이 화면을 액자(iframe)에 넣고 버튼을 누르게 속이는 공격을 막는다.
// (GitHub Pages는 X-Frame-Options 헤더를 설정할 수 없다.)
if (window.top !== window.self) {
  document.body.textContent = "다른 사이트 안에서는 Lyceum을 열 수 없습니다.";
  throw new Error("framed");
}

const app = document.querySelector("#app");

let ticket = 0;
async function render() {
  const mine = ++ticket;
  const [, route, slug, page] = location.hash.split("/");
  try {
    const view = route === "w" && slug ? await workView(decodeURIComponent(slug), Math.max(1, Number(page) || 1))
      : route === "recent" ? await recentView() : route === "admin" ? await adminView() : await worksView();
    if (mine !== ticket) return; // 늦게 도착한 이전 화면은 버린다
    state.dirty = 0;
    app.replaceChildren(...view.flat().filter(Boolean));
  } catch (error) {
    if (mine === ticket) app.replaceChildren(h("p", { class: "error" }, `오류: ${error.message}`));
  }
}

// 상단 안내문. null이면 숨긴다.
function banner(text) {
  const element = document.querySelector("#banner");
  element.hidden = !text;
  element.textContent = text ?? "";
}

function applyStatus({ role, admin, blocked }) {
  Object.assign(state, { role, admin, blocked });
  document.querySelector("#admin-link").hidden = !admin;
}

if (!db) banner("읽기 전용 미리보기입니다. Supabase를 연결하면 로그인과 수정이 켜집니다.");
window.addEventListener("hashchange", () => { closeLexicon(); window.scrollTo(0, 0); render(); });
window.addEventListener("beforeunload", (event) => { if (state.dirty > 0) event.preventDefault(); });

if (db) {
  db.auth.onAuthStateChange((_event, session) => {
    const next = session?.user ?? null;
    const changed = next?.id !== state.user?.id;
    state.user = next;
    renderAuth();
    if (changed) {
      applyStatus({ role: "pending", admin: false, blocked: false });
      banner(null);
    }
    // 콜백 안에서 바로 호출하면 supabase-js가 교착될 수 있어 미룬다.
    if (changed && state.user) setTimeout(async () => {
      try {
        await ensureProfile();
        const status = await myStatus(); // 화면 표시용. 권한은 DB가 다시 검사한다.
        applyStatus(status);
        banner(status.blocked ? "이 계정은 수정이 제한되어 있습니다."
          : !canEdit() ? "승인 대기 중입니다. 관리자가 승인하면 수정할 수 있습니다." : null);
        if (state.dirty === 0) render();
      } catch (error) {
        console.warn(error.message);
      }
    });
    // 토큰 갱신 때는 다시 그리지 않는다. 편집 중인 글이 사라지지 않게 한다.
    if (changed && state.dirty === 0) render();
  });
}
state.render = render;
renderAuth();
render();
