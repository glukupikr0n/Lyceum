// 본문 읽기 도구: 행 바로가기, 고유 링크, 영역본·운율 표시, 여러 줄 편집, 내보내기.
import { bulkEditor } from "./bulk.js";
import { allRows, englishRows, meterRows } from "./data.js";
import { h, rowLink } from "./dom.js";
import { downloadEpub } from "./export.js";
import { canEdit, state } from "./state.js";

// 사용자가 적은 행/절 번호에 해당하는 줄. "33"은 "1.33"으로, "1.2"는 "1.2.1"로도 찾는다.
export function findRow(rows, input) {
  const query = input.trim();
  if (!query) return null;
  const book = rows[0]?.ref.split(".")[0];
  for (const wanted of [query, `${book}.${query}`]) {
    const found = rows.find((r) => r.ref === wanted)
      ?? rows.find((r) => r.ref.startsWith(`${wanted}#`) || r.ref.startsWith(`${wanted}.`));
    if (found) return found;
  }
  return null;
}

// 줄 번호. 누르면 그 줄의 주소를 복사하고 그 줄로 간다.
export function permalink(slug, ref) {
  return h("a", {
    class: "ref", href: rowLink(slug, ref), title: "이 줄의 주소 복사",
    onclick: () => navigator.clipboard?.writeText(new URL(rowLink(slug, ref), location.href).href).catch(() => {}),
  }, ref);
}

function jumpForm(slug) {
  const input = h("input", { placeholder: "행·절 (예: 1.33)", "aria-label": "행 또는 절 번호" });
  return h("form", {
    class: "jump",
    onsubmit: async (event) => {
      event.preventDefault();
      const found = findRow((await allRows(slug, { textOnly: true })).rows, input.value);
      if (!found) return alert("그 번호의 줄이 없습니다.");
      location.hash = rowLink(slug, found.ref);
    },
  }, input, h("button", { type: "submit" }, "이동"));
}

// 켜고 끄는 버튼. 편집 중인 글이 사라지지 않도록 다시 그리지 않고 클래스만 바꾼다.
function toggle(name, label, target) {
  const key = `lyceum.${name}`;
  let on = localStorage.getItem(key) === "1";
  const button = h("button", { type: "button" }, label);
  const apply = () => {
    button.setAttribute("aria-pressed", String(on));
    target.classList.toggle(`show-${name}`, on);
  };
  button.addEventListener("click", () => {
    on = !on;
    localStorage.setItem(key, on ? "1" : "0");
    apply();
  });
  apply();
  return button;
}

export async function extras(slug) {
  const [english, meter] = await Promise.all([englishRows(slug), meterRows(slug)]);
  return { english, meter };
}

// 운율: 음절 위에 장(—)·단(⏑) 표시, | 운각 경계, ‖ 중간 휴지.
export function meterLine(marks) {
  return h("p", { class: "meter", title: "기계 분석한 운율이므로 틀릴 수 있습니다" },
    marks.map(([text, mark]) => (text === "|" || text === "‖"
      ? h("span", { class: "foot" }, text)
      : h("ruby", {}, text, h("rt", {}, mark)))));
}

export function toolbar({ work, passages, list, english, meter }) {
  const slug = work.slug;
  const epub = h("button", {
    type: "button",
    onclick: async () => {
      epub.disabled = true;
      try {
        await downloadEpub(slug);
      } catch (error) {
        alert(`내보내지 못했습니다: ${error.message}`);
      }
      epub.disabled = false;
    },
  }, "EPUB");
  return h("div", { class: "toolbar" },
    jumpForm(slug),
    english && toggle("en", "영역", list),
    meter && toggle("meter", "운율", list),
    state.user && canEdit() && h("button", { type: "button", onclick: () => bulkEditor(list, passages, work) }, "여러 줄 편집"),
    h("a", { href: `#/reading/${encodeURIComponent(slug)}` }, "국역본·읽을거리"),
    h("a", { href: `#/print/${encodeURIComponent(slug)}` }, "인쇄·PDF"),
    epub);
}
