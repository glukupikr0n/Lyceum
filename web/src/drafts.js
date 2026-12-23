// 저장 전 번역을 이 브라우저에 임시 보관한다. 화면이 다시 그려지거나 창을 닫아도 잃지 않는다.
// 계정별로 따로 두며, 저장하거나 "취소"하면 지운다.
import { state } from "./state.js";

const key = (passageId) => `lyceum.draft.${state.user?.id}.${passageId}`;

export function readDraft(passageId) {
  try {
    const draft = JSON.parse(localStorage.getItem(key(passageId)));
    return typeof draft?.body === "string" ? draft : null;
  } catch {
    return null;
  }
}

export function writeDraft(passageId, draft) {
  try {
    localStorage.setItem(key(passageId), JSON.stringify(draft));
  } catch {
    // 저장 공간이 없으면 임시 보관만 건너뛴다.
  }
}

export const dropDraft = (passageId) => localStorage.removeItem(key(passageId));

// Ctrl+Enter(맥은 Cmd+Enter)로 저장. 한글 조합 중의 Enter는 무시한다.
export function submitOnCtrlEnter(event) {
  if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || event.isComposing) return;
  event.preventDefault();
  event.currentTarget.requestSubmit();
}
