// 데이터 접근. Supabase 설정이 있으면 DB를, 없으면 저장소의 JSON(읽기 전용)을 쓴다.
import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY;
export const db = url && key ? createClient(url, key, { auth: { flowType: "pkce" } }) : null;
export const PAGE_SIZE = 60; // 한 쪽에 보이는 줄 수

// revisions에서 profiles로 가는 길이 둘(작성자, 검토자)이라 외래키 이름을 적어야 한다.
const REV = "id,body,notes,comment,is_ai,ai_model,created_at,reviewed_at," +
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

export async function listWorks() {
  if (!db) return json("data/index.json");
  return check(await db.from("works").select("*").order("lang").order("author")).data;
}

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
    return { work, passages, total: work.passages.length };
  }
  const work = check(await db.from("works").select("*").eq("slug", slug).single()).data;
  const { data, count } = check(await db.from("passages")
    .select(`id,ref,seq,text,current_revision_id,rev:revisions!passages_current_fk(${REV})`, { count: "exact" })
    .eq("work_slug", slug).order("seq").range(from, from + PAGE_SIZE - 1));
  return { work, passages: data, total: count };
}

// 형태 분석과 사전은 배포할 때 만든 정적 파일이다 (pipeline/lexicon.py).
const cache = new Map();
function cached(path) {
  if (!cache.has(path)) cache.set(path, json(path, null).catch((error) => { cache.delete(path); throw error; }));
  return cache.get(path);
}
export const wordForms = (slug) => cached(`data/lex/forms/${encodeURIComponent(slug)}.json`);
export const wordContext = (slug) => cached(`data/lex/context/${encodeURIComponent(slug)}.json`);
export const dictionaryShard = (lang, number) => cached(`data/lex/${lang}/${Number(number)}.json`);

export async function history(passageId) {
  return check(await db.from("revisions").select(REV).eq("passage_id", passageId).order("id", { ascending: false })).data;
}

export async function recent() {
  return check(await db.from("revisions")
    .select(`${REV},passage:passages!revisions_passage_id_fkey(ref,seq,work:works(slug,title_ko))`)
    .eq("is_ai", false).order("id", { ascending: false }).limit(50)).data;
}

export async function ensureProfile() {
  check(await db.rpc("ensure_profile"));
}

async function rpc(name, args) {
  return check(await db.rpc(name, args)).data;
}
export const myStatus = () => rpc("my_status");
export const listMembers = () => rpc("list_members");
export const setRole = (id, role) => rpc("set_role", { p_user: id, p_role: role });
export const setReviewed = (revisionId, reviewed) => rpc("set_reviewed", { p_revision: revisionId, p_reviewed: reviewed });
export const unblock = (id) => rpc("set_blocked", { p_user: id, p_blocked: false });
export const rollbackUser = (id, dryRun) => rpc("rollback_user", { p_user: id, p_dry_run: dryRun });

export async function save(passageId, baseId, { body, notes, comment }) {
  return check(await db.rpc("save_translation", {
    p_passage: passageId, p_body: body, p_notes: notes, p_comment: comment, p_base: baseId,
  })).data;
}
