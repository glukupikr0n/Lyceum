// DB 함수가 돌려주는 오류 이름(supabase/schema.sql의 raise exception) -> 화면 문구.
const MESSAGES = {
  login_required: "로그인이 필요합니다.",
  not_approved: "이 작업을 할 권한이 없습니다. 승인 전이라면 관리자의 승인이 필요합니다.",
  reviewer_required: "이 작업을 할 권한이 없습니다.",
  not_yours: "지울 수 없는 글입니다.",
  duplicate: "이미 목록에 있는 항목입니다(숨긴 항목일 수 있습니다).",
  no_work: "DB에 없는 작품입니다.",
  no_resource: "없는 항목입니다.",
  no_proposal: "채택할 수 없는 번역안입니다.",
  own_revision: "자신이 쓴 판은 검토할 수 없습니다.",
  no_user: "없는 사용자입니다.",
  own_admin: "자신의 관리자 권한은 바꿀 수 없습니다.",
  blocked: "이 계정은 수정이 제한되어 있습니다.",
  no_passage: "없는 줄입니다.",
  bad_name: "이름은 2~30자로 적으세요. 보이지 않는 문자는 쓸 수 없습니다.",
  name_taken: "쓸 수 없는 이름입니다. 다른 사람이 쓰고 있거나 예약된 이름입니다.",
  conflict: "그 사이에 다른 사람이 고쳤습니다. 입력한 글을 복사해 두고 새로고침한 뒤 다시 수정하세요.",
  empty: "번역문이 비어 있습니다.",
  too_long: "글이 너무 깁니다.",
  google_required: "Google 계정으로 로그인해야 수정할 수 있습니다.",
  admin_required: "관리자만 할 수 있습니다.",
  current_revision: "지금 번역과 같은 내용은 숨길 수 없습니다. 먼저 고치거나 되돌리세요.",
  no_revision: "그 판이 없습니다.",
  cannot_rollback_admin: "관리자 계정은 롤백할 수 없습니다.",
  rate_limited: "짧은 시간에 너무 많이 저장했습니다. 잠시 뒤 다시 시도하세요.",
};

export const explain = (error, fallback = "실패") => MESSAGES[error.message] ?? `${fallback}: ${error.message}`;
