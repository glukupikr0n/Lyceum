// Google 로그인/로그아웃. 세션 토큰은 supabase-js가 관리한다.
import { db } from "./data.js";
import { h } from "./dom.js";
import { state } from "./state.js";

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
  const name = state.user.user_metadata.full_name ?? state.user.user_metadata.name ?? state.user.email;
  box.replaceChildren(h("span", {}, name), h("button", { onclick: () => db.auth.signOut() }, "로그아웃"));
}
