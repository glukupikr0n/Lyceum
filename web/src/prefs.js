// 보기 설정 팝업: 글꼴(세리프·산세리프)과 줄 간격. 선택은 이 브라우저에만 저장한다.
// 실제 모양은 style.css의 data-font, data-leading 규칙이 정한다.
import { h } from "./dom.js";

// [저장하는 값, 화면에 보이는 이름]. 첫 항목이 아니라 DEFAULT가 기본값이다.
const CHOICES = {
  font: { title: "글꼴", default: "serif", options: [["serif", "세리프 (EB Garamond · KoPub 바탕)"], ["sans", "산세리프 (KoPub 돋움)"]] },
  leading: { title: "줄 간격", default: "normal", options: [["tight", "좁게"], ["normal", "보통"], ["loose", "넓게"], ["wide", "아주 넓게"]] },
};

const read = (name) => {
  const saved = localStorage.getItem(`lyceum.${name}`);
  return CHOICES[name].options.some(([value]) => value === saved) ? saved : CHOICES[name].default;
};
const apply = (name, value) => { document.documentElement.dataset[name] = value; };

export function setupPrefs(button) {
  const groups = Object.entries(CHOICES).map(([name, choice]) => {
    const current = read(name);
    apply(name, current);
    return h("fieldset", {}, h("legend", {}, choice.title), choice.options.map(([value, label]) => h("label", {},
      h("input", {
        type: "radio", name, value, checked: value === current,
        onchange: () => { localStorage.setItem(`lyceum.${name}`, value); apply(name, value); },
      }), label)));
  });
  const dialog = h("dialog", { id: "prefs", "aria-label": "보기 설정" },
    h("form", { method: "dialog" }, groups, h("button", { type: "submit" }, "닫기")));
  // 팝업 바깥(어두운 배경)을 누르면 닫는다.
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  document.body.append(dialog);
  button.addEventListener("click", () => dialog.showModal());
}
