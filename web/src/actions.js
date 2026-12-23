// 줄 옆의 단추: 인용 복사, 훼손 신고.
import { db, reportLine } from "./data.js";
import { h, rowLink } from "./dom.js";
import { explain } from "./messages.js";
import { can, state, who } from "./state.js";

// 인용문: 저자·작품·번호, 원문, 번역(누구의 것인지), 주소.
export function citation(work, p) {
  const place = p.ref.split("#")[0];
  const url = new URL(rowLink(work.slug, p.ref), location.href).href;
  return [`${work.author_ko}, 『${work.title_ko}』 ${place}`, p.text,
    p.rev && `${p.rev.body} (번역: ${who(p.rev)}, Lykeion, CC BY-SA 4.0)`, url].filter(Boolean).join("\n");
}

export function citeButton(work, p) {
  const button = h("button", {
    type: "button", class: "talk",
    onclick: async () => {
      try {
        await navigator.clipboard.writeText(citation(work, p));
        button.textContent = "복사됨";
        setTimeout(() => { button.textContent = "인용"; }, 1500);
      } catch {
        prompt("복사해서 쓰세요", citation(work, p));
      }
    },
  }, "인용");
  return button;
}

export function reportButton(p) {
  if (!db || !state.user || !can("report")) return null;
  return h("button", {
    type: "button", class: "talk",
    onclick: async () => {
      const reason = prompt("무엇이 문제인가요? 관리자에게만 보입니다.");
      if (!reason?.trim()) return;
      try {
        await reportLine(p.id, reason.slice(0, 500));
        alert("관리자에게 알렸습니다.");
      } catch (error) {
        alert(explain(error, "신고하지 못했습니다"));
      }
    },
  }, "신고");
}
