// 작품의 한 줄로 가는 주소.
export const rowLink = (slug, ref) => `#/w/${encodeURIComponent(slug)}/at/${encodeURIComponent(ref)}`;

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
