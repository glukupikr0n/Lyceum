// 작품별 국역본(서점 링크)과 더 읽을거리. 승인된 사용자가 추가하고 댓글을 단다.
// 기본 항목은 web/public/data/reading/<작품>.json 이며 sync.py push가 DB에 올린다.
// DB가 없거나 아직 올리지 않았으면 그 파일을 그대로 보여 준다.
import {
  addResource, addResourceComment, db, hideResource, hideResourceComment,
  listResourceComments, listResources, listWorks, readingList,
} from "./data.js";
import { h } from "./dom.js";
import { explain } from "./messages.js";
import { can, state, when } from "./state.js";

export const STORES = [
  ["교보문고", "https://search.kyobobook.co.kr/search?keyword="],
  ["예스24", "https://www.yes24.com/Product/Search?domain=BOOK&query="],
  ["알라딘", "https://www.aladin.co.kr/search/wsearchresult.aspx?SearchTarget=Book&SearchWord="],
];
const GROUPS = ["주석서", "고전적 연구", "최근 연구", "기타"];

// 이용자가 넣은 주소도 오므로 https만 링크로 만든다.
const external = (label, href) => h("a", { href, target: "_blank", rel: "noopener noreferrer nofollow ugc" }, label);
const linkOf = (url) => (/^https:\/\/[^\s]+$/.test(url) ? external(new URL(url).hostname, url) : null);

const fromFile = (list) => [
  ...list.translations.map((t) => ({ ...t, kind: "translation", author: t.translator })),
  ...list.further.map((f) => ({ ...f, kind: "further", grp: f.group, title: f.cite })),
];

function describe(r) {
  if (r.kind === "further") {
    return [r.title, [r.author, r.publisher, r.year].some(Boolean) && h("small", {}, ` · ${[r.author, r.publisher, r.year].filter(Boolean).join(" · ")}`),
      r.note && h("p", { class: "notes" }, r.note), linkOf(r.url) && h("p", { class: "links" }, linkOf(r.url))];
  }
  const query = encodeURIComponent(r.isbn || `${r.title} ${r.author}`);
  return [h("strong", {}, r.title), ` — ${[r.author && `${r.author} 옮김`, r.publisher, r.year].filter(Boolean).join(" · ")}`,
    r.isbn && h("small", {}, ` · ISBN ${r.isbn}`), r.note && h("p", { class: "notes" }, r.note),
    h("p", { class: "links" }, STORES.map(([name, base]) => external(name, base + query)), linkOf(r.url))];
}

const act = async (action, after) => {
  try {
    await action();
    await after();
  } catch (error) {
    alert(explain(error));
  }
};

// 항목 하나: 설명 + 댓글 + 지우기.
function item(r, reload) {
  const li = h("li", {}, describe(r));
  if (!r.id) return li;
  if (r.added_by || r.added_name) li.append(h("p", { class: "notes" }, `${r.adder?.display_name ?? r.added_name ?? "이용자"}님이 추가 · 확인되지 않은 서지`));
  let count = r.talk?.[0]?.count ?? 0;
  let box = null;
  const label = () => (count > 0 ? `댓글 ${count}` : "댓글");
  const toggle = h("button", { type: "button", class: "talk", "aria-expanded": "false" }, label());

  async function show() {
    const comments = await listResourceComments(r.id);
    count = comments.length;
    toggle.textContent = label();
    const input = h("textarea", { rows: 2, maxlength: 2000, required: true, "aria-label": "댓글" });
    box.replaceChildren(
      h("ul", { class: "recent" }, comments.map((c) => h("li", {},
        h("div", { class: "meta" }, h("strong", {}, c.author?.display_name ?? c.author_name ?? "이름 없음"), h("time", {}, when(c.created_at)),
          state.user && (state.admin || c.author_id === state.user.id)
            && h("button", { type: "button", onclick: () => { if (confirm("이 댓글을 지울까요?")) act(() => hideResourceComment(c.id), show); } }, "삭제")),
        h("p", { class: "body" }, c.body)))),
      state.user && can("resource")
        ? h("form", { onsubmit: (event) => { event.preventDefault(); act(() => addResourceComment(r.id, input.value), show); } },
          input, h("button", { type: "submit" }, "남기기"))
        : h("p", { class: "notes" }, "승인된 사용자만 쓸 수 있습니다."));
  }

  toggle.addEventListener("click", () => {
    if (box) {
      box.remove();
      box = null;
    } else {
      box = h("section", { class: "comments" });
      li.append(box);
      act(() => Promise.resolve(), show);
    }
    toggle.setAttribute("aria-expanded", String(box !== null));
  });
  li.append(toggle);
  if (state.user && (state.admin || r.added_by === state.user.id)) {
    li.append(" ", h("button", { type: "button", class: "talk", onclick: () => { if (confirm("이 항목을 목록에서 지울까요?")) act(() => hideResource(r.id), reload); } }, "삭제"));
  }
  return li;
}

// 추가 양식. 번역본과 참고 문헌은 받는 칸이 다르다.
function addForm(slug, kind, reload) {
  const field = (name, placeholder, max, extra = {}) => h("input", { name, placeholder, "aria-label": placeholder, maxlength: max, ...extra });
  const book = kind === "translation";
  const form = h("form", {
    class: "add",
    onsubmit: (event) => {
      event.preventDefault();
      const value = (name) => form.elements[name]?.value ?? "";
      act(() => addResource({
        p_work: slug, p_kind: kind, p_grp: value("grp"), p_title: value("title"), p_author: value("author"),
        p_publisher: value("publisher"), p_year: value("year"), p_isbn: value("isbn"), p_note: value("note"), p_url: value("url"),
      }), reload);
    },
  },
  !book && h("select", { name: "grp", "aria-label": "분류" }, GROUPS.map((g) => h("option", { value: g }, g))),
  field("title", book ? "서명" : "서지 (저자, 제목, 출판지, 연도)", 500, { required: true }),
  book && field("author", "옮긴이", 200, { required: true }),
  book && field("publisher", "출판사", 200),
  book && field("year", "출간 연도 (예: 2020)", 4, { pattern: "[0-9]{4}" }),
  book && field("isbn", "ISBN (서점 검색에 씁니다)", 17),
  field("note", "한 줄 설명", 500),
  field("url", "링크 (https://…)", 500, { type: "url", pattern: "https://.*" }),
  h("button", { type: "submit" }, "추가"));
  return h("details", {}, h("summary", {}, book ? "번역본 추가" : "읽을거리 추가"), form);
}

export async function readingView(slug) {
  const [works, list] = await Promise.all([listWorks(), readingList(slug)]);
  const work = works.find((w) => w.slug === slug);
  if (!work) return [h("h1", {}, "읽을거리"), h("p", {}, "없는 작품입니다.")];
  const body = h("div", {});

  async function load() {
    const stored = db ? await listResources(slug) : [];
    const rows = stored.length > 0 ? stored : fromFile(list ?? { translations: [], further: [] });
    const editor = db && state.user && can("resource");
    const ul = (items) => h("ul", { class: "recent" }, items.map((r) => item(r, load)));
    const further = rows.filter((r) => r.kind === "further");
    body.replaceChildren(
      h("h2", {}, "한국어 번역본"),
      h("p", { class: "notes" }, "서점 이름을 누르면 그 서점의 검색 결과가 열립니다. 재고와 판본은 서점에서 확인하세요. 광고나 제휴 링크가 아닙니다."),
      ul(rows.filter((r) => r.kind === "translation")),
      editor ? addForm(slug, "translation", load) : "",
      h("h2", {}, "더 읽을거리"),
      ...GROUPS.map((group) => {
        const items = further.filter((r) => r.grp === group);
        return items.length > 0 ? h("section", {}, h("h3", {}, group), ul(items)) : "";
      }),
      editor ? addForm(slug, "further", load) : h("p", { class: "notes" }, db ? "승인된 사용자는 항목을 추가하고 댓글을 달 수 있습니다." : ""));
  }

  await load();
  return [
    h("p", {}, h("a", { href: `#/w/${encodeURIComponent(slug)}` }, "← 본문")),
    h("h1", {}, `${work.title_ko} · 읽을거리`),
    body,
    h("p", { class: "notes" }, "기본 항목은 웹 검색으로 서지를 확인한 것입니다. 이용자가 추가한 항목은 확인되지 않았습니다. 목록이 전부는 아닙니다."),
  ];
}
