// DB 함수가 돌려주는 오류 이름(supabase/schema.sql의 raise exception) -> 화면 문구.
const MESSAGES = {
  login_required: "로그인이 필요합니다.",
  blocked: "이 계정은 수정이 제한되어 있습니다.",
  conflict: "그 사이에 다른 사람이 고쳤습니다. 입력한 글을 복사해 두고 새로고침한 뒤 다시 수정하세요.",
  empty: "번역문이 비어 있습니다.",
  too_long: "글이 너무 깁니다.",
  google_required: "Google 계정으로 로그인해야 수정할 수 있습니다.",
  admin_required: "관리자만 할 수 있습니다.",
  cannot_rollback_admin: "관리자 계정은 롤백할 수 없습니다.",
  rate_limited: "짧은 시간에 너무 많이 저장했습니다. 잠시 뒤 다시 시도하세요.",
};

export const explain = (error, fallback = "실패") => MESSAGES[error.message] ?? `${fallback}: ${error.message}`;
