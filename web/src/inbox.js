// 알림: 내가 고치거나 글을 남긴 줄에 다른 사람이 한 일. 어디까지 봤는지는 이 브라우저에 적어 둔다.
import { db, myActivity } from "./data.js";
import { h, refLabel, rowLink } from "./dom.js";
import { KINDS } from "./comments.js";
import { state, when } from "./state.js";

const key = () => `lyceum.seen.${state.user.id}`;
const seen = () => localStorage.getItem(key()) ?? "";
const newer = (event) => new Date(event.at) > new Date(seen() || 0);

function setCount(n) {
  const text = n > 0 ? `(${n})` : "";
  for (const badge of document.querySelectorAll("#inbox-link .count, #inbox-count")) badge.textContent = text;
}

export async function refreshInbox() {
  if (!state.user) return;
  setCount((await myActivity()).filter(newer).length);
}

export async function inboxView() {
  if (!db || !state.user) return [h("p", {}, "로그인하면 알림을 볼 수 있습니다.")];
  const events = await myActivity();
  const fresh = new Set(events.filter(newer));
  if (events.length > 0) localStorage.setItem(key(), events[0].at);
  setCount(0);
  return [h("h1", {}, "알림"),
    events.length === 0 && h("p", {}, "아직 알림이 없습니다. 고치거나 글을 남긴 줄에 다른 사람이 손대면 여기에 보입니다."),
    h("ul", { class: "recent" }, events.map((e) => h("li", {},
      h("div", { class: "meta" }, fresh.has(e) && h("strong", {}, "새 알림"),
        e.kind === "resource"
          ? h("a", { href: `#/reading/${encodeURIComponent(e.work_slug)}` }, "읽을거리")
          : h("a", { href: rowLink(e.work_slug, e.ref) }, refLabel(e.ref)),
        h("span", {}, e.kind === "adopted" ? "내 번역안이 채택됐습니다" : `${e.actor}님의 ${e.kind === "revision" ? "수정" : e.kind === "resource" ? "댓글" : KINDS[e.kind]}`), h("time", {}, when(e.at))),
      h("p", { class: "body" }, e.body))))];
}
