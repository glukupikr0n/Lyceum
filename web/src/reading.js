// 본문 읽기 도구: 행 바로가기, 고유 링크, 운율 표시, 여러 줄 편집, 내보내기.
import { bulkEditor } from "./bulk.js";
import { allRows, db, meterRows, movedRef } from "./data.js";
import { visible } from "./layout.js";
import { continuesRef, h, refLabel, rowLink, toast } from "./dom.js";
import { downloadEpub } from "./export.js";
import { canEdit, state } from "./state.js";

// 사용자가 적은 행/절 번호에 해당하는 줄. "33"은 "1.33"으로, "1.2"는 "1.2.1"로도 찾는다.
// 문장은 절 경계를 넘기도 한다. 그 절에서 시작하는 문장이 없으면, 그 절을 품은 앞 문장을 고른다.
function containing(rows, wanted) {
  // "17a"(Stephanus)와 "1094a5"(Bekker)를 같은 순서로 견준다.
  const order = (ref) => {
    const match = /^(\d+)([a-e])(\d*)/.exec(ref);
    return match ? (Number(match[1]) * 10 + match[2].charCodeAt(0) - 96) * 1000 + Number(match[3]) : NaN;
  };
  const target = order(wanted);
  if (!(target >= order(rows[0].ref) && target <= order(rows.at(-1).ref))) return undefined;
  return rows.findLast((r) => order(r.ref) <= target);
}

export function findRow(rows, input) {
  // 화면에 보이는 "19d·2"(또는 "19d.2")로도 찾는다.
  const query = input.trim().replace(/^(\d+[a-e]\d*)[·.](\d+)$/, "$1#$2");
  if (!query) return null;
  const book = rows[0]?.ref.split(".")[0];
  // 권 번호를 붙여 다시 찾는 것은 "권.행" 꼴의 작품에서만. 쪽 번호에 붙이면 없는 번호가 첫 줄로 간다.
  for (const wanted of /^\d+\./.test(rows[0]?.ref) ? [query, `${book}.${query}`] : [query]) {
    const found = rows.find((r) => r.ref === wanted)
      ?? rows.find((r) => r.ref.startsWith(`${wanted}#`) || r.ref.startsWith(`${wanted}.`))
      // 쪽 번호: "17"은 17a부터, Bekker의 "1094a"는 1094a1부터 찾는다.
      ?? (/^\d+$/.test(wanted) ? rows.find((r) => new RegExp(`^${wanted}[a-e]`).test(r.ref)) : undefined)
      ?? (/^\d+[a-e]$/.test(wanted) ? rows.find((r) => new RegExp(`^${wanted}\\d`).test(r.ref)) : undefined)
      ?? containing(rows, wanted);
    if (found) return found;
  }
  return null;
}

// 줄 번호. 누르면 그 줄의 주소를 복사하고 그 줄로 간다.
// top: 쪽의 첫 줄. 앞 줄이 보이지 않으므로 절 번호를 함께 적는다.
export function permalink(slug, ref, top = false) {
  const part = ref.split("#")[1] ?? "1";
  const n = Number.parseInt(part, 10);
  // 줄을 나눠 생긴 "원래번호+1"은 앞 줄에 이어지는 줄이다.
  const more = n > 1 || ref.includes("+");
  return h("a", {
    class: more && !top ? "ref sentence" : "ref", href: rowLink(slug, ref), title: `${refLabel(ref)} · 이 줄의 주소 복사`,
    "aria-label": refLabel(ref),
    onclick: () => navigator.clipboard?.writeText(new URL(rowLink(slug, ref), location.href).href)
      .then(() => toast("줄 주소를 복사했습니다."), () => {}),
  }, more && !top ? (continuesRef(ref) ? "·" : ref.includes("#") ? part : refLabel(ref)) : refLabel(ref));
}

function jumpForm(slug) {
  const input = h("input", { placeholder: "행·절 (예: 17a)", "aria-label": "행 또는 절 번호" });
  return h("form", {
    class: "jump",
    onsubmit: async (event) => {
      event.preventDefault();
      const wanted = await movedRef(slug, input.value);
      const found = findRow((await allRows(slug, { textOnly: true })).rows, wanted);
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
  return { meter: await meterRows(slug) };
}

// 운율: 음절 위에 장(—)·단(⏑) 표시, | 운각 경계, ‖ 중간 휴지.
export function meterLine(marks) {
  return h("p", { class: "meter", title: "기계 분석한 운율이므로 틀릴 수 있습니다" },
    marks.map(([text, mark]) => (text === "|" || text === "‖"
      ? h("span", { class: "foot" }, text)
      : h("ruby", {}, text, h("rt", {}, mark)))));
}

// 지금 보는 줄 뒤의 첫 미번역 줄로 간다. 끝까지 없으면 처음부터 다시 찾는다.
async function nextEmpty(slug) {
  const { rows } = await allRows(slug);
  const here = document.querySelector(".line.target")
    ?? [...document.querySelectorAll(".rows article")].find((a) => a.getBoundingClientRect().bottom > 40);
  const at = rows.findIndex((r) => r.ref === here?.dataset.ref);
  // 처음 누를 때는 지금 줄도 후보다. 이미 옮겨 온 줄(.target)에서는 그 다음부터 찾는다.
  const from = here?.classList.contains("target") ? at + 1 : Math.max(at, 0);
  const found = [...rows.slice(from), ...rows.slice(0, from)].find((r) => !r.rev);
  if (!found) return alert("빈 줄이 없습니다.");
  const hash = rowLink(slug, found.ref);
  if (location.hash === hash) document.querySelector(".line.target")?.scrollIntoView({ block: "center" });
  else location.hash = hash;
}

export function toolbar({ work, passages, list, meter }) {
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
  // 순서와 표시 여부는 관리자가 정한다(layout.js의 ITEMS.tools와 이름이 같아야 한다).
  const tools = {
    jump: () => jumpForm(slug),
    next: () => (!db || canEdit()) && h("button", { type: "button", onclick: () => nextEmpty(slug).catch((error) => alert(`찾지 못했습니다: ${error.message}`)) }, "다음 빈 줄"),
    meter: () => meter && toggle("meter", "운율", list),
    bulk: () => state.user && canEdit() && h("button", { type: "button", onclick: () => bulkEditor(list, passages, work) }, "여러 줄 편집"),
    reading: () => h("a", { href: `#/reading/${encodeURIComponent(slug)}` }, "국역본·읽을거리"),
    print: () => h("a", { href: `#/print/${encodeURIComponent(slug)}` }, "PDF (인쇄)"),
    epub: () => epub,
  };
  // 숨긴 버튼은 만들지 않으므로, 숨긴 토글(운율)은 꺼진 상태가 된다.
  // 첫 줄은 이동과 다음 빈 줄, 둘째 줄은 나머지. 인쇄와 EPUB은 "인쇄" 단추 하나에 모은다.
  const build = (ids) => ids.map((id) => tools[id]()).filter(Boolean);
  const shown = visible("tools");
  const first = (id) => id === "jump" || id === "next";
  const exported = (id) => id === "print" || id === "epub";
  const files = build(shown.filter(exported));
  return h("div", {},
    h("div", { class: "toolbar" }, build(shown.filter(first))),
    h("div", { class: "toolbar" }, build(shown.filter((id) => !first(id) && !exported(id))),
      files.length > 0 && h("details", { class: "dropdown" }, h("summary", {}, "인쇄"), h("div", {}, files))));
}
