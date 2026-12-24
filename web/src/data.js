// 데이터 접근. Supabase 설정이 있으면 DB를, 없으면 저장소의 JSON(읽기 전용)을 쓴다.
import { arrange } from "./catalog.js";
import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const db = url && key ? createClient(url, key, { auth: { flowType: "pkce" } }) : null;
export const PAGE_SIZE = 60; // 한 쪽에 보이는 줄 수

// revisions에서 profiles로 가는 길이 둘(작성자, 검토자)이라 외래키 이름을 적어야 한다.
const REV = "id,body,notes,comment,is_ai,ai_model,created_at,reviewed_at,hidden_at,author_name,reviewer_name," +
  "author:profiles!revisions_author_id_fkey(id,display_name),reviewer:profiles!revisions_reviewed_by_fkey(id,display_name)";

function check({ data, error, count }) {
  if (error) throw new Error(error.message);
  return { data, count };
}

async function json(path, fallback) {
  const response = await fetch(path);
  if (response.ok && response.headers.get("content-type")?.includes("json")) return response.json();
  if (fallback !== undefined) return fallback;
  throw new Error(`불러오지 못했습니다: ${path}`);
}

// 관리자가 고친 제목·저자 이름·순서·태그. 읽지 못해도(예: schema.sql 적용 전) 작품은 보인다.
async function catalogRows(slug, author) {
  const one = (query, column, value) => (value === undefined ? query : query.eq(column, value));
  const read = async (query) => {
    try { return check(await query).data; } catch (error) { console.warn(error.message); return []; }
  };
  return Promise.all([
    read(one(db.from("work_info").select("slug,title_ko,tags,position"), "slug", slug)),
    read(one(db.from("author_info").select("author,name_ko,position"), "author", author)),
  ]);
}
async function named(work) {
  if (!db) return arrange([work])[0];
  return arrange([work], ...await catalogRows(work.slug, work.author))[0];
}
export async function listWorks() {
  if (!db) return arrange(await json("data/index.json"));
  const [works, rows] = await Promise.all([
    db.from("works").select("*").order("lang").order("author").order("slug").then((r) => check(r).data), catalogRows()]);
  return arrange(works, ...rows);
}
export const saveWorkMeta = (slug, title, tags) => rpc("save_work_meta", { p_work: slug, p_title_ko: title, p_tags: tags });
export const saveAuthorName = (author, name) => rpc("save_author_name", { p_author: author, p_name_ko: name });
export const setAuthorOrder = (authors) => rpc("set_author_order", { p_authors: authors });
export const setWorkOrder = (slugs) => rpc("set_work_order", { p_works: slugs });

export async function loadWork(slug, page) {
  const from = (page - 1) * PAGE_SIZE;
  if (!db) {
    const safe = encodeURIComponent(slug);
    const work = await json(`data/${safe}.json`);
    const drafts = await json(`data/drafts/${safe}.json`, {});
    const passages = work.passages.slice(from, from + PAGE_SIZE).map((p) => {
      const d = drafts[p.ref];
      return { ...p, rev: d ? { body: d.text, notes: d.notes, is_ai: true, ai_model: d.model } : null };
    });
    return { work: await named(work), passages, total: work.passages.length };
  }
  const work = check(await db.from("works").select("*").eq("slug", slug).single()).data;
  const { data, count } = check(await db.from("passages")
    .select(`id,ref,seq,text,speaker,current_revision_id,rev:revisions!passages_current_fk(${REV}),talk:comments!comments_passage_id_fkey(count)`,
      { count: "exact" })
    .eq("work_slug", slug).order("seq").range(from, from + PAGE_SIZE - 1));
  return { work: await named(work), passages: data, total: count };
}

// 작품의 모든 줄. textOnly면 번역 없이 원문만(바로가기·검색용).
export async function allRows(slug, { textOnly = false } = {}) {
  if (!db || (textOnly && !(await editedWorks()).has(slug))) {
    const safe = encodeURIComponent(slug);
    const work = await cached(`data/${safe}.json`);
    if (textOnly) return { work, rows: work.passages };
    const drafts = await json(`data/drafts/${safe}.json`, {});
    return { work, rows: work.passages.map((p) => ({ ...p, rev: drafts[p.ref] ? { body: drafts[p.ref].text, is_ai: true } : null })) };
  }
  const work = check(await db.from("works").select("*").eq("slug", slug).single()).data;
  const rows = [];
  for (let from = 0; ; from += 500) {
    const { data } = check(await db.from("passages")
      .select("ref,seq,text,speaker,rev:revisions!passages_current_fk(body,is_ai,reviewed_at)")
      .eq("work_slug", slug).order("seq").range(from, from + 499));
    rows.push(...data);
    if (data.length < 500) return { work, rows };
  }
}

// 사이트에서 줄을 나누거나 합친 작품. 그런 작품은 저장소의 원문 파일이 낡았으므로 DB에서 읽는다.
let edited = null;
function editedWorks() {
  edited ??= db.from("works").select("slug").eq("lines_edited", true)
    .then(({ data }) => new Set((data ?? []).map((w) => w.slug)));  // 열이 없는 옛 DB면 빈 목록
  return edited;
}
const lineRpc = async (name, args) => {
  const data = await rpc(name, args);
  edited = null;
  return data;
};
// 합쳐 없앤 줄의 번호면 지금 줄의 번호를, 아니면 받은 번호를 돌려준다.
export async function movedRef(slug, ref) {
  if (!db || !(await editedWorks()).has(slug)) return ref;
  // 주소의 번호는 "19d·2"처럼 적혔을 수 있다.
  const wanted = ref.trim().replace(/^(\d+[a-e]\d*)[·.](\d+)$/, "$1#$2");
  const { data } = await db.from("moved_lines").select("merged_into").eq("slug", slug).eq("ref", wanted).maybeSingle();
  return data?.merged_into ?? ref;  // 보기가 없는 옛 DB면 그대로
}
export const splitLine = (passage, head) => lineRpc("split_line", { p_passage: passage, p_head: head });
export const mergeLine = (passage) => lineRpc("merge_line", { p_passage: passage });
export const lineEdits = (slug) => rpc("list_line_edits", { p_work: slug });

// slugs: 찾을 작품. 없으면 전체. limit: 가져올 최대 줄 수.
export async function searchTranslations(query, slugs = null, limit = 100) {
  if (!db) {
    const found = [];
    for (const work of await listWorks()) {
      if (slugs && !slugs.includes(work.slug)) continue;
      const drafts = await json(`data/drafts/${encodeURIComponent(work.slug)}.json`, {});
      for (const [ref, d] of Object.entries(drafts)) {
        if (d.text.includes(query)) found.push({ slug: work.slug, ref, text: d.text });
      }
    }
    return found.slice(0, limit);
  }
  const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`; // LIKE의 특수 문자는 글자 그대로 찾는다
  let request = db.from("passages")
    .select("work_slug,ref,rev:revisions!passages_current_fk!inner(body)")
    .ilike("rev.body", pattern);
  if (slugs) request = request.in("work_slug", slugs);
  const { data } = check(await request.order("work_slug").order("seq").limit(limit));
  return data.map((r) => ({ slug: r.work_slug, ref: r.ref, text: r.rev.body }));
}

// 작품별 진행: [{slug, total, translated, edited, reviewed, last_at, first_empty}] (검토 화면, 첫 화면)
export async function progress() {
  if (db) {
    // 로그인했으면 바뀐 작품을 다시 세어 받고, 아니면 저장된 합계를 읽는다.
    const { data: { session } } = await db.auth.getSession();
    const stored = session ? await db.rpc("work_progress_all") : null;
    if (stored?.data && !stored.error) return stored.data;
    const saved = await db.from("work_stats").select("*").gt("total", 0);
    if (!saved.error && saved.data.length) return saved.data;
    return check(await db.from("work_progress").select("*")).data;
  }
  return Promise.all((await listWorks()).map(async (w) => {
    const { rows } = await allRows(w.slug);
    return { slug: w.slug, total: rows.length, translated: rows.filter((r) => r.rev).length, edited: 0, reviewed: 0,
      last_at: null, first_empty: rows.find((r) => !r.rev)?.ref ?? null };
  }));
}

// 사람이 고쳤지만 아직 검토하지 않은 줄.
export async function reviewQueue() {
  return check(await db.from("passages")
    .select(`work_slug,ref,rev:revisions!passages_current_fk!inner(${REV})`)
    .eq("rev.is_ai", false).is("rev.reviewed_at", null).order("work_slug").order("seq").limit(100)).data;
}

export async function listComments(passageId) {
  return check(await db.from("comments")
    .select("id,author_id,author_name,kind,source,body,created_at,author:profiles!comments_author_id_fkey(display_name)")
    .eq("passage_id", passageId).order("id")).data;
}

export async function listGlossary() {
  if (!db) return json("data/glossary.json", []);
  return check(await db.from("glossary").select("id,lang,term,korean,note,avoid").order("lang").order("term").limit(1000)).data;
}

// 압축해 둔 낱말 분석 파일. 서버가 이미 풀어 보냈을 수도 있어 첫 바이트로 가린다. 없으면 null.
async function packed(path) {
  const response = await fetch(`${path}.gz`);
  if (response.status === 404 || response.headers.get("content-type")?.includes("html")) return null;
  if (!response.ok) throw new Error(`불러오지 못했습니다: ${path}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return JSON.parse(new TextDecoder().decode(bytes));
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
}

// 형태 분석과 사전은 배포할 때 만든 정적 파일이다 (pipeline/lexicon.py).
const cache = new Map();
function cached(path, read = () => json(path, null)) {
  if (!cache.has(path)) cache.set(path, read().catch((error) => { cache.delete(path); throw error; }));
  return cache.get(path);
}
const analysis = (path) => cached(path, () => packed(path));
export const wordForms = (slug) => analysis(`data/lex/forms/${encodeURIComponent(slug)}.json`);
export const wordContext = (slug) => analysis(`data/lex/context/${encodeURIComponent(slug)}.json`);
export const dictionaryShard = (lang, number) => analysis(`data/lex/${lang}/${Number(number)}.json`);
export const headwords = (lang, letter) => analysis(`data/lex/dict/${lang}/${encodeURIComponent(letter)}.json`);
export const concordance = (lang) => analysis(`data/lex/conc/${encodeURIComponent(lang)}.json`);
export const readingList = (slug) => cached(`data/reading/${encodeURIComponent(slug)}.json`);

// DB의 국역본·읽을거리 (숨긴 것은 RLS가 거른다).
export async function listResources(slug) {
  return check(await db.from("resources")
    .select("id,kind,grp,title,author,publisher,year,isbn,note,url,added_by,added_name,adder:profiles!resources_added_by_fkey(display_name),talk:resource_comments(count)")
    .eq("work_slug", slug).order("id")).data;
}
export async function listResourceComments(resource) {
  return check(await db.from("resource_comments")
    .select("id,author_id,author_name,body,created_at,author:profiles!resource_comments_author_id_fkey(display_name)")
    .eq("resource_id", resource).order("id")).data;
}
export const addResource = (args) => rpc("add_resource", args);
export const hideRevision = (id, hidden) => rpc("hide_revision", { p_revision: id, p_hidden: hidden });
export const addResourceComment = (resource, body) => rpc("add_resource_comment", { p_resource: resource, p_body: body });
export const hideResource = (id) => rpc("hide_resource", { p_id: id });
export const hideResourceComment = (id) => rpc("hide_resource_comment", { p_id: id });
export const meterRows = (slug) => cached(`data/meter/${encodeURIComponent(slug)}.json`);

export async function history(passageId) {
  return check(await db.from("revisions").select(REV).eq("passage_id", passageId).order("id", { ascending: false })).data;
}

export async function recent() {
  return check(await db.from("revisions")
    .select(`${REV},passage:passages!revisions_passage_id_fkey!inner(ref,seq,work:works(slug,title_ko))`)
    .eq("is_ai", false).order("id", { ascending: false }).limit(50)).data;
}

export async function ensureProfile() {
  check(await db.rpc("ensure_profile"));
}

async function rpc(name, args) {
  return check(await db.rpc(name, args)).data;
}
export const myStatus = () => rpc("my_status");
export const setAdmin = (id, admin) => rpc("set_admin", { p_user: id, p_admin: admin });
export const deleteAccount = () => rpc("delete_account");
export const listPermissions = () => rpc("list_permissions");
export const setPermission = (role, perm, on) => rpc("set_permission", { p_role: role, p_perm: perm, p_on: on });
export const getPromotion = () => rpc("get_promotion");
export const savePromotion = (after) => rpc("save_promotion", { p_after: after });
export const saveWorkAbout = (slug, about) => rpc("save_work_about", { p_work: slug, p_about: about });
export const saveWorkCover = (slug, cover) => rpc("save_work_cover", { p_work: slug, p_cover: cover });

// 작품 개요와 표지, 기여자. DB가 없으면 비어 있다.
export async function workInfo(slug) {
  return db ? check(await db.from("work_info").select("about,cover").eq("slug", slug)).data[0] ?? null : null;
}
export async function covers() {
  if (!db) return new Map();
  const { data } = check(await db.from("work_info").select("slug,cover").neq("cover", ""));
  return new Map(data.map((r) => [r.slug, r.cover]));
}
export async function contributors(slug) {
  if (!db) return [];
  return check(await db.from("work_contributors").select("name,lines").eq("slug", slug).order("lines", { ascending: false }).limit(200)).data;
}
export const listMembers = () => rpc("list_members");
export const setRole = (id, role) => rpc("set_role", { p_user: id, p_role: role });
export const setReviewed = (revisionId, reviewed) => rpc("set_reviewed", { p_revision: revisionId, p_reviewed: reviewed });
export const addComment = (passage, body, kind, source) => rpc("add_comment", { p_passage: passage, p_body: body, p_kind: kind, p_source: source });
export const adoptProposal = (id, base) => rpc("adopt_proposal", { p_id: id, p_base: base });
export const reportLine = (passage, reason) => rpc("report_line", { p_passage: passage, p_reason: reason });
export const listReports = () => rpc("list_reports");
export const resolveReport = (id) => rpc("resolve_report", { p_id: id });
export const myActivity = () => rpc("my_activity");
export const hideComment = (id) => rpc("hide_comment", { p_id: id });
export const saveGlossary = (lang, term, korean, note, avoid) => rpc("save_glossary", { p_lang: lang, p_term: term, p_korean: korean, p_note: note, p_avoid: avoid });
export const deleteGlossary = (id) => rpc("delete_glossary", { p_id: id });
export const unblock = (id) => rpc("set_blocked", { p_user: id, p_blocked: false });
export const rollbackUser = (id, dryRun) => rpc("rollback_user", { p_user: id, p_dry_run: dryRun });

export async function save(passageId, baseId, { body, notes, comment }) {
  return check(await db.rpc("save_translation", {
    p_passage: passageId, p_body: body, p_notes: notes, p_comment: comment, p_base: baseId,
  })).data;
}

// 화면 배치 설정 (layout.js). DB가 없으면 이 브라우저의 값, 그것도 없으면 저장소의 백업을 쓴다.
export async function loadLayout() {
  if (!db) {
    const local = localStorage.getItem("lyceum.layout");
    return local ? JSON.parse(local) : json("data/layout.json", {});
  }
  return check(await db.from("layout").select("config").maybeSingle()).data?.config ?? {};
}

export async function saveLayout(config) {
  if (!db) return localStorage.setItem("lyceum.layout", JSON.stringify(config));
  check(await db.rpc("save_layout", { p_config: config }));
}

// 목차 (sections.js). DB에 아직 없으면 저장소의 기본 목차를 쓴다.
export async function listSections(slug) {
  const file = () => json(`data/sections/${encodeURIComponent(slug)}.json`, []);
  if (!db) return file();
  return check(await db.from("sections").select("ref,title").eq("work_slug", slug)).data;
}
export const saveSection = (slug, ref, title) => rpc("save_section", { p_work: slug, p_ref: ref, p_title: title });

// 책갈피 (marks.js). [{slug, ref, id(줄), memo}]
const localMarks = () => {
  try {
    const list = JSON.parse(localStorage.getItem("lyceum.marks") ?? "[]");
    return Array.isArray(list) ? list.filter((m) => typeof m?.slug === "string" && typeof m?.ref === "string") : [];
  } catch {
    return [];
  }
};
export async function listMarks() {
  if (!db) return localMarks();
  const { data } = check(await db.from("bookmarks")
    .select("passage_id,memo,passage:passages(work_slug,ref)").order("created_at", { ascending: false }));
  return data.map((m) => ({ id: m.passage_id, memo: m.memo, slug: m.passage.work_slug, ref: m.passage.ref }));
}
export async function setMark({ slug, ref, id }, on, memo) {
  if (db) return rpc("set_bookmark", { p_passage: id, p_on: on, p_memo: memo });
  const rest = localMarks().filter((m) => !(m.slug === slug && m.ref === ref));
  localStorage.setItem("lyceum.marks", JSON.stringify(on ? [{ slug, ref, memo }, ...rest] : rest));
}

export const myLines = () => rpc("my_lines");
export const setDisplayName = (name) => rpc("set_display_name", { p_name: name });
export const badges = () => rpc("badges");
export const restoredAuthors = () => rpc("restored_authors");
export const linkRestored = (oldId, user) => rpc("link_restored", { p_old: oldId, p_user: user });
export const addWorkRequest = (args) => rpc("add_work_request", args);
export const listWorkRequests = () => rpc("list_work_requests");
export const deleteWorkRequest = (id) => rpc("delete_work_request", { p_id: id });
