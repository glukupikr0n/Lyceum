// 화면 배치: 메뉴·도구 버튼의 순서와 표시, 본문 열의 순서와 너비, 첫 화면 문구.
// 관리자가 #/layout 화면에서 바꾸고 DB(layout 표)에 저장한다.
//
// 새 버튼이나 메뉴를 만들었다면 아래 ITEMS에 한 줄 더하면 배치 화면에 나타난다.
// (저장된 설정에 없는 항목은 맨 뒤에 보인다.) 저장된 값은 믿지 않고 normalize()를 거쳐 쓴다.
import { loadLayout } from "./data.js";

export const ITEMS = {
  // id는 index.html 메뉴의 href. 내 메뉴와 관리 드롭다운은 여기서 바꾸지 않는다.
  menu: { "#/": "작품", "#/search": "검색", "#/dict": "사전", "#/terms": "핵심어", "#/glossary": "표기집", "#/marks": "책갈피", "#/review": "검토", "#/recent": "최근 수정" },
  // id는 reading.js toolbar()의 이름.
  tools: { jump: "행 바로가기", next: "다음 빈 줄", meter: "운율", bulk: "여러 줄 편집", reading: "국역본·읽을거리", print: "PDF (인쇄)", epub: "EPUB" },
  // 본문 한 줄의 세 칸. 순서만 바꾸고 숨기지는 않는다.
  columns: { side: "번호·버튼", original: "원문", translation: "번역" },
};
// 원문 : 번역 너비. auto는 화면 크기에 맞춘 기본값(style.css).
export const WIDTHS = { auto: "자동", "1:1": "1 : 1", "2:3": "2 : 3", "1:2": "1 : 2", "3:2": "3 : 2", "2:1": "2 : 1" };
export const TEXTS = {
  contact: { label: "연락용 이메일 (사이트 아래에 누구에게나 보입니다)", max: 100, default: "" },
  title: { label: "첫 화면 제목", max: 60, default: "원전을 함께 옮깁니다" },
  lead: { label: "첫 화면 안내문", max: 300, default: "AI가 만든 초벌 번역을 누구나 읽고, 로그인하면 고칠 수 있습니다. 모든 수정은 이름과 함께 남습니다." },
};

// 모르는 값은 버리고 빠진 값은 채운다. 어떤 값이 와도 화면이 깨지지 않아야 한다.
export function normalize(saved) {
  const source = saved && typeof saved === "object" ? saved : {};
  const out = { width: Object.hasOwn(WIDTHS, source.width) ? source.width : "auto" };
  for (const [group, items] of Object.entries(ITEMS)) {
    const list = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === "string" && Object.hasOwn(items, id)) : []);
    const order = [...new Set(list(source[group]?.order))];
    out[group] = {
      order: [...order, ...Object.keys(items).filter((id) => !order.includes(id))],
      hidden: group === "columns" ? [] : [...new Set(list(source[group]?.hidden))],
    };
  }
  for (const [key, text] of Object.entries(TEXTS)) {
    out[key] = typeof source[key] === "string" && source[key].trim() ? source[key].trim().slice(0, text.max) : text.default;
  }
  // mailto: 주소에 다른 것이 끼어들지 못하게 평범한 이메일 모양만 받는다.
  if (!/^[\w.+-]+@[\w-]+(\.[\w-]+)+$/.test(out.contact)) out.contact = "";
  return out;
}

export let layout = normalize({});

// 보이는 항목만 정해진 순서로.
export const visible = (group) => layout[group].order.filter((id) => !layout[group].hidden.includes(id));

// 메뉴와 열 너비처럼 화면을 다시 그리지 않아도 되는 부분을 반영한다.
export function applyLayout(saved) {
  layout = normalize(saved);
  const nav = document.querySelector("header nav");
  for (const id of layout.menu.order) {
    const link = nav.querySelector(`a[href="${id}"]`);
    link.hidden = layout.menu.hidden.includes(id);
    nav.append(link);
  }
  const contact = document.querySelector("#contact");
  contact.hidden = !layout.contact;
  const mail = contact.querySelector("a");
  mail.textContent = layout.contact;
  mail.href = `mailto:${layout.contact}`;
  const style = document.documentElement.style;
  const order = layout.columns.order;
  const custom = layout.width !== "auto" || order.join() !== Object.keys(ITEMS.columns).join();
  if (custom) {
    const [original, translation] = (layout.width === "auto" ? "2:3" : layout.width).split(":");
    const width = { side: "4.5rem", original: `${original}fr`, translation: `${translation}fr` };
    style.setProperty("--cols", order.map((id) => width[id]).join(" "));
    style.setProperty("--sub", order[0] === "side" ? "2 / -1" : "1 / -1"); // 댓글이 차지할 칸
  } else {
    style.removeProperty("--cols");
    style.removeProperty("--sub");
  }
}

export async function refreshLayout() {
  try {
    applyLayout(await loadLayout());
  } catch (error) {
    console.warn(error.message); // 배치를 못 읽어도 사이트는 기본 배치로 열린다.
  }
}
