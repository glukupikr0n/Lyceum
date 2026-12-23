// 화면색: 라이트 / 다크 / 세피아. 고른 적이 없으면 기기가 어두울 때 다크, 아니면 세피아.
// 선택은 이 브라우저에만 저장한다. 색은 style.css의 data-theme 규칙에 있다.
import { h } from "./dom.js";

const THEMES = { light: "라이트", dark: "다크", sepia: "세피아" };

export function setupTheme(container) {
  const system = () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "sepia");
  const chosen = () => {
    const saved = localStorage.getItem("lyceum.theme");
    return Object.hasOwn(THEMES, saved) ? saved : null;
  };
  const buttons = Object.entries(THEMES).map(([id, name]) => {
    const button = h("button", { type: "button", onclick: () => { localStorage.setItem("lyceum.theme", id); apply(); } }, name);
    button.dataset.id = id;
    return button;
  });
  const summary = h("summary", {});
  function apply() {
    const theme = chosen() ?? system();
    document.documentElement.dataset.theme = theme;
    for (const button of buttons) button.setAttribute("aria-pressed", String(button.dataset.id === theme));
    summary.replaceChildren(h("span", { class: "wide-only" }, "화면색: "), THEMES[theme]);
  }
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", apply);
  container.replaceChildren(summary, h("div", {}, buttons));
  apply();
}
