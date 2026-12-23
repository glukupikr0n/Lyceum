// 화면 배치 편집(#/layout). 끌어 놓거나 ▲▼로 순서를 바꾸고, 체크를 끄면 숨긴다.
// DB가 있으면 관리자만 저장할 수 있다(DB가 다시 검사한다). 없으면 이 브라우저에만 저장해 시험한다.
import { db, saveLayout } from "./data.js";
import { h } from "./dom.js";
import { applyLayout, ITEMS, layout, normalize, TEXTS, WIDTHS } from "./layout.js";
import { explain } from "./messages.js";
import { state } from "./state.js";

export async function layoutView() {
  if (db && !state.admin) return [h("p", {}, "관리자만 볼 수 있습니다.")];
  const draft = structuredClone(layout);
  const changed = () => { state.dirty = 1; }; // 저장하기 전에 화면이 저절로 다시 그려지지 않게 한다.
  const message = h("p", { role: "status" });

  function sortable(group, title, canHide) {
    const list = h("ul", { class: "sortable" });
    let dragged = null;
    const move = (from, to) => {
      const order = draft[group].order;
      if (to < 0 || to >= order.length || from === to) return;
      order.splice(to, 0, ...order.splice(from, 1));
      changed();
      paint();
    };
    const paint = () => list.replaceChildren(...draft[group].order.map((id, i) => h("li", {
      draggable: "true",
      ondragstart: (event) => { dragged = i; event.dataTransfer.setData("text/plain", id); },
      ondragover: (event) => event.preventDefault(),
      ondrop: (event) => { event.preventDefault(); if (dragged !== null) move(dragged, i); dragged = null; },
    },
    h("span", { class: "grip", "aria-hidden": "true" }, "⠿"),
    h("label", {}, canHide && h("input", {
      type: "checkbox", checked: !draft[group].hidden.includes(id),
      onchange: (event) => {
        const hidden = draft[group].hidden.filter((other) => other !== id);
        draft[group].hidden = event.target.checked ? hidden : [...hidden, id];
        changed();
      },
    }), ITEMS[group][id]),
    h("button", { type: "button", "aria-label": `${ITEMS[group][id]} 위로`, disabled: i === 0, onclick: () => move(i, i - 1) }, "▲"),
    h("button", { type: "button", "aria-label": `${ITEMS[group][id]} 아래로`, disabled: i === draft[group].order.length - 1, onclick: () => move(i, i + 1) }, "▼"))));
    paint();
    return h("section", {}, h("h2", {}, title), list);
  }

  async function save(config) {
    try {
      await saveLayout(config);
      applyLayout(config);
      state.dirty = 0;
      await state.render();
      document.querySelector("#app [role=status]").textContent = "저장했습니다.";
    } catch (error) {
      message.textContent = explain(error, "저장 실패");
    }
  }

  const width = h("select", { "aria-label": "원문과 번역 너비", onchange: (event) => { draft.width = event.target.value; changed(); } },
    Object.entries(WIDTHS).map(([value, label]) => h("option", { value, selected: draft.width === value }, label)));
  const texts = Object.entries(TEXTS).map(([key, text]) => {
    const field = h(key === "lead" ? "textarea" : "input", { maxlength: text.max, rows: key === "lead" ? 3 : null,
      oninput: (event) => { draft[key] = event.target.value; changed(); } });
    field.value = draft[key];
    return h("label", {}, text.label, field);
  });
  return [h("h1", {}, "화면 배치"),
    h("p", { class: "lead" }, db ? "저장하면 모든 방문자에게 바로 적용됩니다."
      : "읽기 전용 미리보기입니다. 저장한 배치는 이 브라우저에만 적용됩니다."),
    sortable("menu", "위 메뉴", true),
    sortable("tools", "작품 화면의 버튼", true),
    sortable("columns", "본문 열 (위에서부터 = 왼쪽부터)", false),
    h("section", {}, h("h2", {}, "너비와 문구"), h("label", {}, "원문 : 번역 ", width), texts),
    h("div", { class: "meta" },
      h("button", { type: "button", onclick: () => save(normalize(draft)) }, "저장"),
      h("button", { type: "button", onclick: () => confirm("기본 배치로 되돌릴까요?") && save({ contact: layout.contact }) }, "기본값으로")),
    message];
}
