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

export function renderAuth() {
  const box = document.querySelector("#auth");
  if (!db) return box.replaceChildren();
  if (!state.user) return box.replaceChildren(h("button", { onclick: login }, "Google로 로그인"));
  box.replaceChildren(h("a", { href: "#/me", title: "마이페이지" }, `${displayName()} 님`),
    h("button", { onclick: () => db.auth.signOut() }, "로그아웃"));
}
