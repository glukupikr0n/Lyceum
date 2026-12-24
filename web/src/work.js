// 작품 개요: 표지, 설명, 전체 진행률, 기여자. 설명과 표지는 관리자가 고친다.
import { authorHref } from "./author.js";
import { contributors, db, listWorks, progress, saveWorkAbout, saveWorkCover, workInfo } from "./data.js";
import { h, refLabel, rowLink } from "./dom.js";
import { explain } from "./messages.js";
import { readPlace } from "./marks.js";
import { state, when } from "./state.js";

const MAX_WIDTH = 360;
const MAX_HEIGHT = 540;
const MAX_LENGTH = 200000; // supabase/schema.sql의 work_info와 같은 한도

export const percent = (part, total) => (total ? Math.floor((part / total) * 100) : 0);

export function progressBar(row) {
  const done = percent(row.translated, row.total);
  const reviewed = percent(row.reviewed, row.total);
  const span = (name, width) => {
    const element = h("span", { class: name });
    element.style.width = `${width}%`; // CSP 때문에 style 속성 대신 CSSOM으로 넣는다
    return element;
  };
  return h("span", { class: "bar", "aria-hidden": "true" }, span("rv", reviewed), span("tr", done - reviewed));
}

export const coverImage = (work, cover) => (cover
  ? h("img", { class: "cover", src: cover, alt: `${work.title_ko} 표지` })
  : h("span", { class: "cover none", "aria-hidden": "true" }, work.title_ko.slice(0, 1)));

// 고른 그림을 작은 JPEG로 다시 그린다. 용량이 줄고, 사진의 위치 정보 같은 부가 정보가 빠진다.
async function shrink(file) {
  const image = await createImageBitmap(file).catch(() => {
    throw new Error("읽을 수 없는 그림 파일입니다.");
  });
  const scale = Math.min(1, MAX_WIDTH / image.width, MAX_HEIGHT / image.height);
  const canvas = h("canvas", { width: Math.round(image.width * scale), height: Math.round(image.height * scale) });
  const context = canvas.getContext("2d");
  context.fillStyle = "#fff"; // JPEG는 투명한 곳이 검게 되므로 흰 바탕을 깐다
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.85, 0.7, 0.55, 0.4]) {
    const url = canvas.toDataURL("image/jpeg", quality);
    if (url.length <= MAX_LENGTH) return url;
  }
  throw new Error("그림이 너무 복잡합니다. 다른 그림을 써 주세요.");
}

async function save(action) {
  try {
    await action();
    await state.render();
  } catch (error) {
    alert(explain(error, "저장하지 못했습니다"));
  }
}

// 관리자의 표지 올리기·지우기 단추.
export function coverControls(work, cover) {
  if (!db || !state.admin) return null;
  const input = h("input", { type: "file", accept: "image/*", hidden: true,
    onchange: () => input.files[0] && save(async () => saveWorkCover(work.slug, await shrink(input.files[0]))) });
  return h("span", { class: "cover-controls" }, input,
    h("button", { type: "button", class: "talk", "aria-label": `${work.title_ko} 표지 ${cover ? "바꾸기" : "올리기"}`,
      onclick: () => input.click() }, cover ? "표지 바꾸기" : "표지 올리기"),
    cover && h("button", { type: "button", class: "talk",
      onclick: () => confirm("표지를 지울까요?") && save(() => saveWorkCover(work.slug, "")) }, "지우기"));
}

function aboutEditor(work, about) {
  const area = h("textarea", { rows: 6, maxlength: 3000, "aria-label": "작품 설명" });
  area.value = area.defaultValue = about;
  return h("details", { class: "about-edit" }, h("summary", {}, about ? "설명 고치기" : "설명 쓰기"), area,
    h("button", { type: "button", onclick: () => save(async () => {
      await saveWorkAbout(work.slug, area.value);
      area.defaultValue = area.value;
    }) }, "저장"));
}

export async function overviewView(slug) {
  const work = (await listWorks()).find((w) => w.slug === slug);
  if (!work) return [h("h1", {}, "작품 개요"), h("p", {}, "없는 작품입니다.")];
  // 개요나 기여자를 못 읽어도(schema.sql을 적용하기 전) 나머지는 보여 준다.
  const soft = (promise, fallback) => promise.catch((error) => { console.warn(error.message); return fallback; });
  const [info, done, people] = await Promise.all([
    soft(workInfo(slug), null), soft(progress(), []), soft(contributors(slug), [])]);
  const row = done.find((p) => p.slug === slug);
  const cover = info?.cover ?? "";
  const about = info?.about ?? "";
  const id = encodeURIComponent(slug);
  const place = readPlace();
  const link = (href, label) => h("a", { href }, label);
  const fact = (label, value) => value !== null && value !== undefined && [h("dt", {}, label), h("dd", {}, value)];
  const share = (part) => `${part} / ${row.total}줄 (${percent(part, row.total)}%)`;

  return [
    h("div", { class: "overview" },
      h("div", { class: "overview-cover" }, coverImage(work, cover), coverControls(work, cover)),
      h("div", {},
        h("h1", {}, work.title_ko),
        h("p", { class: "lead" }, h("a", { href: authorHref(work.author_ko) }, work.author_ko), " · ", h("i", { lang: work.lang }, `${work.author}, ${work.title}`)),
        about ? h("p", { class: "about" }, about) : h("p", { class: "notes" }, "아직 설명이 없습니다."),
        db && state.admin && aboutEditor(work, about),
        h("div", { class: "toolbar" },
          link(`#/w/${id}`, "본문 읽기"),
          place?.slug === slug && link(rowLink(slug, place.ref), `이어서 읽기 ${refLabel(place.ref)}`),
          link(`#/read/${id}`, "문단 단위로 읽기"),
          link(`#/reading/${id}`, "국역본·읽을거리")))),
    row && h("section", {}, h("h2", {}, "진행"),
      h("div", { class: "prog wide" }, progressBar(row), h("small", {}, `번역 ${percent(row.translated, row.total)}% · 검토 ${percent(row.reviewed, row.total)}%`)),
      h("dl", { class: "account" },
        fact("번역", share(row.translated)),
        db && fact("사람이 수정", share(row.edited)),
        db && fact("검토 완료", share(row.reviewed)),
        fact("마지막 수정", row.last_at ? when(row.last_at) : null))),
    db && h("section", {}, h("h2", {}, `기여자 (${people.length})`),
      people.length === 0 ? h("p", {}, "아직 없습니다. AI 초벌을 고치면 여기에 이름이 남습니다.")
        : h("ul", { class: "people" }, people.map((p) => h("li", {}, h("strong", {}, p.name), h("small", {}, ` ${p.lines}줄`))))),
    h("p", { class: "notes" }, "원문: ", h("a", { href: work.source_url, rel: "noopener", target: "_blank" }, "Perseus 원본"), ` · ${work.license}`),
  ];
}
