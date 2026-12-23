// 검토자용 줄 고치기: 한 줄을 두 줄로 나누거나 다음 줄과 합친다. 권한은 DB의 split_line·merge_line이 검사한다.
import { db, lineEdits, mergeLine, splitLine } from "./data.js";
import { h, refLabel, rowLink } from "./dom.js";
import { explain } from "./messages.js";
import { canEdit, canReview, state, when } from "./state.js";

const ACTIONS = { split: "나눔", merge: "합침" };

// 누가 언제 나누고 합쳤는지. 되돌릴 때 찾아보라고 편집 상자 아래에 둔다.
function editLog(slug) {
  const box = h("div", { class: "notes" });
  lineEdits(slug).then((rows) => {
    if (!rows?.length) return;
    box.replaceChildren(h("p", {}, "이 작품의 최근 줄 고치기"), h("ul", {}, rows.map((r) => h("li", {},
      h("a", { href: rowLink(slug, r.ref) }, refLabel(r.ref)), ` ${ACTIONS[r.action]} (${r.other_ref}) · ${r.name} · ${when(r.at)}`))));
  }).catch((error) => console.warn(error.message));
  return box;
}

export function lineButton(slug, passage, article, isLast) {
  if (!db || !state.user || !canReview() || !canEdit()) return null;
  const button = h("button", { type: "button", class: "talk", "aria-expanded": "false" }, "줄 고치기");
  let box = null;

  async function run(action) {
    if (state.dirty > 0) return alert("저장하지 않은 번역이 있습니다. 먼저 저장하거나 취소하세요.");
    try {
      await action();
      await state.render();
    } catch (error) {
      alert(explain(error, "줄을 고치지 못했습니다"));
    }
  }

  // 새 줄이 시작될 낱말을 누른다. 앞부분은 원문 그대로 잘라 보낸다(빈칸은 DB가 다듬는다).
  function words() {
    return [...passage.text.matchAll(/\S+/g)].map((match) => (match.index === 0
      ? h("span", {}, match[0])
      : h("button", {
        type: "button",
        onclick: () => {
          const head = passage.text.slice(0, match.index);
          if (confirm(`이렇게 나눌까요?\n\n1) ${head.trim()}\n2) ${passage.text.slice(match.index)}`)) run(() => splitLine(passage.id, head));
        },
      }, match[0])));
  }

  button.addEventListener("click", () => {
    if (box) {
      box.remove();
      box = null;
    } else {
      box = h("section", { class: "comments line-edit" },
        h("p", { class: "notes" }, "둘째 줄이 시작될 낱말을 누르세요. 번역과 댓글은 앞 줄에 남습니다."),
        h("p", { class: "original words", lang: article.querySelector(".original")?.lang }, words()),
        !isLast && h("button", {
          type: "button",
          onclick: () => {
            if (confirm("다음 줄과 합칠까요? 두 번역은 이어 붙이고 검토 표시는 풀립니다.")) run(() => mergeLine(passage.id));
          },
        }, "다음 줄과 합치기"),
        editLog(slug));
      article.append(box);
    }
    button.setAttribute("aria-expanded", String(box !== null));
  });
  return button;
}
