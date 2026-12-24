// 첫 화면의 전체 진행 원형 그래프: 전체 줄 가운데 번역된 줄, 그중 사람이 검토한 줄.
import { h } from "./dom.js";

const NS = "http://www.w3.org/2000/svg";
const svg = (tag, props, ...children) => {
  const element = document.createElementNS(NS, tag);
  for (const [key, value] of Object.entries(props)) element.setAttribute(key, value);
  element.append(...children);
  return element;
};

const number = (n) => n.toLocaleString("ko-KR");
// 조금이라도 있으면 0%로, 남아 있으면 100%로 보이지 않게 한다.
export function share(part, whole) {
  if (!part || !whole) return "0%";
  const value = (part / whole) * 100;
  if (value < 0.1) return "0.1% 미만";
  if (value > 99.9 && part < whole) return "99.9%";
  return `${Number(value.toFixed(1))}%`;
}

const LANG_NAMES = { grc: "그리스어", lat: "라틴어" };

export function overall(rows, works = []) {
  const sum = (key) => rows.reduce((total, row) => total + (row[key] ?? 0), 0);
  const total = sum("total");
  if (!total) return null;
  const translated = sum("translated");
  const reviewed = sum("reviewed");

  // 둘레를 100으로 둔 원(r = 100/2π)을 12시에서부터 채운다.
  let start = 0;
  const arc = (name, count) => {
    if (!count) return "";
    const length = (count / total) * 100;
    const circle = svg("circle", { class: name, cx: 21, cy: 21, r: 15.9155,
      "stroke-dasharray": `${length} ${100 - length}`, "stroke-dashoffset": 25 - start });
    start += length;
    return circle;
  };
  const label = `전체 ${number(total)}줄 가운데 ${share(translated, total)} 번역, 번역한 줄의 ${share(reviewed, translated)}를 사람이 검토`;
  const chart = svg("svg", { viewBox: "0 0 42 42", role: "img", "aria-label": label },
    svg("circle", { class: "rest", cx: 21, cy: 21, r: 15.9155 }),
    arc("rv", reviewed), arc("tr", translated - reviewed));

  const key = (name, title, value) => h("li", {}, h("span", { class: `key ${name}`, "aria-hidden": "true" }),
    h("span", {}, title), h("strong", {}, value));
  // 원문 언어별 막대. 색은 원형 그래프와 같다.
  const of = new Map(rows.map((row) => [row.slug, row]));
  const languages = Object.entries(LANG_NAMES).map(([id, name]) => {
    const mine = works.filter((w) => w.lang === id).map((w) => of.get(w.slug)).filter(Boolean);
    const all = mine.reduce((n, row) => n + row.total, 0);
    if (!all) return null;
    const done = mine.reduce((n, row) => n + (row.translated ?? 0), 0);
    const checked = mine.reduce((n, row) => n + (row.reviewed ?? 0), 0);
    const part = (cls, count) => {
      const element = h("span", { class: cls });
      element.style.width = `${(count / all) * 100}%`; // CSP 때문에 style 속성 대신 CSSOM으로 넣는다
      return element;
    };
    return h("li", {}, h("span", {}, name),
      h("span", { class: "bar", "aria-hidden": "true" }, part("rv", checked), part("tr", done - checked)),
      h("small", {}, `${share(done, all)} · ${number(all)}줄`));
  });

  const figure = (value, title) => h("div", {}, h("strong", {}, number(value)), h("small", {}, title));
  return h("section", { class: "overall", "aria-label": "전체 번역 진행" },
    h("div", { class: "donut" }, chart, h("div", { "aria-hidden": "true" }, h("strong", {}, share(translated, total)), h("small", {}, "번역"))),
    h("div", { class: "overall-text" },
      h("div", { class: "figures" }, figure(works.length, "작품"), figure(new Set(works.map((w) => w.author_ko)).size, "저자"),
        figure(total, "원문 줄"), figure(translated, "번역한 줄")),
      h("ul", { class: "legend" },
        key("rv", "사람이 검토함", `${number(reviewed)}줄 · 번역의 ${share(reviewed, translated)}`),
        key("tr", "검토 전", `${number(translated - reviewed)}줄`),
        key("rest", "번역 전", `${number(total - translated)}줄`)),
      h("ul", { class: "langs" }, languages)));
}
