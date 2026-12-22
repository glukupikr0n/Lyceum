// 작품별 국역본(서점 링크)과 더 읽을거리. 내용은 web/public/data/reading/<작품>.json 을 손으로 고친다.
// 확인한 서지만 싣는다. 서점 링크는 ISBN(없으면 서명과 옮긴이)으로 검색하는 주소다.
import { listWorks, readingList } from "./data.js";
import { h } from "./dom.js";

export const STORES = [
  ["교보문고", "https://search.kyobobook.co.kr/search?keyword="],
  ["예스24", "https://www.yes24.com/Product/Search?domain=BOOK&query="],
  ["알라딘", "https://www.aladin.co.kr/search/wsearchresult.aspx?SearchTarget=Book&SearchWord="],
];
const GROUPS = ["주석서", "고전적 연구", "최근 연구"];

const external = (label, href) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, label);

function translation(t) {
  const query = encodeURIComponent(t.isbn || `${t.title} ${t.translator}`);
  return h("li", {},
    h("strong", {}, t.title), ` — ${t.translator} 옮김 · ${t.publisher} · ${t.year}`,
    t.isbn && h("small", {}, ` · ISBN ${t.isbn}`),
    t.note && h("p", { class: "notes" }, t.note),
    h("p", { class: "links" }, STORES.map(([name, base]) => external(name, base + query))));
}

export async function readingView(slug) {
  const [works, list] = await Promise.all([listWorks(), readingList(slug)]);
  const work = works.find((w) => w.slug === slug);
  if (!work || !list) return [h("h1", {}, "읽을거리"), h("p", {}, "아직 목록이 없습니다.")];
  return [
    h("p", {}, h("a", { href: `#/w/${encodeURIComponent(slug)}` }, "← 본문")),
    h("h1", {}, `${work.title_ko} · 읽을거리`),
    h("h2", {}, "한국어 번역본"),
    h("p", { class: "notes" }, "서점 이름을 누르면 그 서점의 검색 결과가 열립니다. 재고와 판본은 서점에서 확인하세요. 광고나 제휴 링크가 아닙니다."),
    h("ul", { class: "recent" }, list.translations.map(translation)),
    h("h2", {}, "더 읽을거리"),
    GROUPS.map((group) => {
      const items = list.further.filter((f) => f.group === group);
      return items.length > 0 && h("section", {}, h("h3", {}, group), h("ul", { class: "recent" }, items.map((f) =>
        h("li", {}, f.cite, f.note && h("p", { class: "notes" }, f.note),
          /^https:\/\//.test(f.url) && h("p", { class: "links" }, external("링크", f.url))))));
    }),
    h("p", { class: "notes" }, "이 목록은 전부가 아니며, 웹 검색으로 서지를 확인한 것만 실었습니다."),
  ];
}
