# KoPub World 바탕·돋움을 웹에서 쓰기

**지금 상태:** 사이트가 글꼴 파일을 함께 배포합니다. 그런데 배포처의 말이 서로 다릅니다.

- 글꼴에 동봉된 약관(`web/public/fonts/KoPubWorld-LICENSE.md`): 삽입·재배포 허용
- [한국출판인회의 안내](https://www.kopus.org/biz-electronic-font2-2/): 서버에 올려 웹서비스에 임베딩하려면 **별도 승인 필요**

## 승인을 받으려면

위 안내 페이지의 연락처로 문의합니다. 정해진 신청 양식은 확인하지 못했습니다. 문의 글 초안:

> 안녕하십니까. 비영리 고전 번역 웹사이트를 운영하려 합니다.
> - 사이트: https://orthophlox.github.io/Lykeion/
> - 내용: 그리스어·라틴어 원전의 한국어 번역을 함께 다듬는 공개 사이트 (광고·유료 서비스 없음)
> - 사용 서체: KoPubWorld 바탕체·돋움체 Medium, Bold (WOFF2, 수정·서브셋 없이 그대로)
> - 사용 방식: 사이트 서버에 글꼴 파일을 두고 CSS @font-face로 불러옵니다.
>
> 이 방식의 사용 승인을 요청드립니다. 필요한 서류나 조건이 있으면 알려 주십시오.

## 승인 전까지 웹폰트를 끄려면

GitHub → Settings → Secrets and variables → Actions → **Variables**에 `KOPUB_WEBFONT` = `off`를 추가하고
"Deploy site"를 다시 실행합니다. 글꼴 파일을 배포하지 않고, 방문자 컴퓨터에 KoPubWorld가 있으면 그것을,
없으면 기기의 기본 명조·고딕을 씁니다. 지우면 원래대로 돌아옵니다.
