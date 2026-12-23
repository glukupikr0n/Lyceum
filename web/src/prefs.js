// 읽기 설정 팝업: 보기 방식(줄(행) 단위·문단 단위), 글꼴, 줄 간격, 화면색. 선택은 이 브라우저에만 저장한다.
// 실제 모양은 style.css의 data-font, data-leading 규칙이 정한다.
import { h } from "./dom.js";

// [저장하는 값, 화면에 보이는 이름]. 첫 항목이 아니라 DEFAULT가 기본값이다.
const CHOICES = {
  font: { title: "글꼴", default: "serif", options: [["serif", "세리프 (EB Garamond · KoPub 바탕)"], ["sans", "산세리프 (KoPub 돋움)"]] },
  size: { title: "글자 크기", default: "normal", options: [["small", "작게"], ["normal", "보통"], ["large", "크게"], ["xlarge", "아주 크게"]] },
  leading: { title: "줄 간격", default: "normal", options: [["tight", "좁게"], ["normal", "보통"], ["loose", "넓게"], ["wide", "아주 넓게"]] },
};

const read = (name) => {
  const saved = localStorage.getItem(`lyceum.${name}`);
  return CHOICES[name].options.some(([value]) => value === saved) ? saved : CHOICES[name].default;
};
const apply = (name, value) => { document.documentElement.dataset[name] = value; };

// 지금 보는 작품의 보기 방식 고르기. 작품 화면이 아니면 비워 둔다.
function viewChoice(dialog) {
  const [, mode, slug] = location.hash.match(/^#\/(w|read)\/([^/]+)/) ?? [];
  if (!slug) return [];
  const pick = (target, label) => h("button", {
    type: "button", "aria-pressed": String(mode === target),
    onclick: () => { dialog.close(); if (mode !== target) location.hash = `#/${target}/${slug}`; },
  }, label);
  return [h("legend", {}, "보기 방식"), h("div", { class: "seg" }, pick("w", "줄(행) 단위"), pick("read", "문단 단위"))];
}

// extra: 다른 모듈이 만든 고르기 칸(화면색).
export function setupPrefs(button, ...extra) {
  const groups = Object.entries(CHOICES).map(([name, choice]) => {
    const current = read(name);
    apply(name, current);
    return h("fieldset", {}, h("legend", {}, choice.title), choice.options.map(([value, label]) => h("label", {},
      h("input", {
        type: "radio", name, value, checked: value === current,
        onchange: () => { localStorage.setItem(`lyceum.${name}`, value); apply(name, value); },
      }), label)));
  });
  const view = h("fieldset", {});
  const dialog = h("dialog", { id: "prefs", "aria-label": "읽기 설정" },
    h("form", { method: "dialog" }, view, groups, extra, h("button", { type: "submit" }, "닫기")));
  // 팝업 바깥(어두운 배경)을 누르면 닫는다.
  dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
  document.body.append(dialog);
  button.addEventListener("click", () => {
    const choices = viewChoice(dialog);
    view.replaceChildren(...choices);
    view.hidden = choices.length === 0;
    dialog.showModal();
  });
}
