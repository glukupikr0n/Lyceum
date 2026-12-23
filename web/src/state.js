// 화면들이 함께 쓰는 상태. 권한 판단에는 쓰지 않는다(권한은 DB가 검사한다).
export const state = {
  user: null,     // 로그인한 사용자
  admin: false,   // 관리자 버튼을 보일지
  role: "pending", // pending / editor / reviewer
  blocked: false,
  name: null,     // DB의 표시 이름
  since: null,    // 가입일
  passed: 0,      // 남의 검토를 통과한 줄 수
  need: 0,        // 검토자 자동 승격 기준 (0이면 없음)
  dirty: 0,       // 열려 있는 편집 창 수. 0보다 크면 화면을 다시 그리지 않는다.
  render: () => {}, // main.js가 채운다
};

// 상태를 읽기 전이거나 DB가 옛 버전이면 구글 이름을 보인다.
export const displayName = () => state.name ?? state.user?.user_metadata.full_name ?? state.user?.user_metadata.name ?? state.user?.email;

export const canEdit = () => !state.blocked && (state.admin || state.role !== "pending");
export const canReview = () => !state.blocked && (state.admin || state.role === "reviewer");

// 판의 검토 상태 표시. [문구, CSS 클래스]
export const statusOf = (rev) =>
  rev.reviewed_at ? ["검토 완료", "badge done"] : rev.is_ai ? ["AI 초벌", "badge ai"] : ["수정됨", "badge"];

export const when = (iso) => (iso ? new Date(iso).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" }) : "");
// author_name: 백업에서 복원해 계정이 없는 글.
export const who = (rev) => (rev.is_ai ? "AI 초벌" : rev.author?.display_name ?? rev.author_name ?? "이름 없음");
