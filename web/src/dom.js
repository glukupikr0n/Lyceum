// 화면에 보이는 줄 번호. 저장하는 ref "19d#2"는 "19d에서 시작하는 둘째 문장"이다.
// 판본 번호(베커 "402a5", 스테파누스 "19d")에는 문장 번호를 붙이지 않고, 그 밖에는 둘째 문장부터 붙인다.
const EDITION = /^\d+[a-e]\d*(?=#)/;
export const refLabel = (ref) => EDITION.exec(ref)?.[0] ?? ref.replace(/#1$/, "").replace("#", "·");
// 앞 줄과 판본 번호가 같은 줄. 번호를 되풀이하지 않는다.
export const continuesRef = (ref) => EDITION.test(ref) && !ref.endsWith("#1");

// 작품의 한 줄로 가는 주소.
export const rowLink = (slug, ref) => `#/w/${encodeURIComponent(slug)}/at/${encodeURIComponent(ref)}`;

// 잠깐 보였다 사라지는 알림. 화면을 다시 그려도 남도록 본문 밖에 붙인다.
export function toast(text) {
  document.querySelector(".toast")?.remove();
  const element = h("p", { class: "toast", role: "status" }, text);
  document.body.append(element);
  setTimeout(() => element.remove(), 2000);
}

// 화면 요소를 만드는 유일한 도구: h(태그, 속성, ...자식).
// 문자열 자식은 글자로만 들어간다. 스크립트 주입을 막기 위해 innerHTML은 어디에서도 쓰지 않는다.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (value !== false && value != null) el.setAttribute(key, value === true ? "" : value);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}
