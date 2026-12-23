// Google 로그인/로그아웃. 세션 토큰은 supabase-js가 관리한다.
import { db } from "./data.js";
import { h } from "./dom.js";
import { displayName, state } from "./state.js";

export async function login() {
  const { error } = await db.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: location.origin + location.pathname },
  });
  if (error) alert(`로그인 실패: ${error.message}`);
}

// 로그인 전에는 로그인 버튼, 뒤에는 이름을 단 드롭다운(index.html의 #user-menu).
export function renderAuth() {
  const box = document.querySelector("#auth");
  const menu = document.querySelector("#user-menu");
  menu.hidden = !(db && state.user);
  box.replaceChildren(...(db && !state.user ? [h("button", { onclick: login }, "Google로 로그인")] : []));
  if (!menu.hidden) document.querySelector("#user-name").textContent = `${displayName()} 님`;
}

export function setupAuth() {
  document.querySelector("#logout").addEventListener("click", () => db.auth.signOut());
}
