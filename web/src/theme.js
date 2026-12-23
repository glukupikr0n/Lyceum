// 화면색: 라이트 / 다크 / 세피아. 고른 적이 없으면 기기가 어두울 때 다크, 아니면 라이트.
// 선택은 이 브라우저에만 저장한다. 색은 style.css의 data-theme 규칙에 있고, 고르는 곳은 "읽기 설정"(prefs.js)이다.
import { h } from "./dom.js";

const THEMES = { light: "라이트", dark: "다크", sepia: "세피아" };

// 저장된 화면색을 적용하고, 설정 창에 넣을 고르기 칸을 돌려준다.
export function setupTheme() {
  const system = () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const chosen = () => {
    const saved = localStorage.getItem("lyceum.theme");
    return Object.hasOwn(THEMES, saved) ? saved : null;
  };
  const inputs = Object.keys(THEMES).map((id) => h("input", {
    type: "radio", name: "theme", value: id,
    onchange: () => { localStorage.setItem("lyceum.theme", id); apply(); },
  }));
  function apply() {
    const theme = chosen() ?? system();
    document.documentElement.dataset.theme = theme;
    for (const input of inputs) input.checked = input.value === theme;
  }
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", apply);
  apply();
  return h("fieldset", {}, h("legend", {}, "화면색"), inputs.map((input) => h("label", {}, input, THEMES[input.value])));
}
