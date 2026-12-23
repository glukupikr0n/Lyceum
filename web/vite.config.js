// 빌드 설정. 배포본에만 CSP(허용한 곳 말고는 불러오거나 접속하지 못하게 하는 규칙)를 넣는다.
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const url = loadEnv(mode, process.cwd()).VITE_SUPABASE_URL;
  // 접속은 이 사이트와, 설정한 Supabase 한 곳만 허용한다.
  const connect = ["'self'", url && new URL(url).origin].filter(Boolean).join(" ");
  const csp = `default-src 'self'; img-src 'self' data:; connect-src ${connect}; object-src 'none'; base-uri 'none'; form-action 'self'`;
  return {
    base: "./",
    // 작은 글꼴 조각을 data: 주소로 끼워 넣으면 CSP가 막으므로 모두 파일로 둔다.
    build: { assetsInlineLimit: 0 },
    plugins: [{
      // KOPUB_WEBFONT=off면 KoPub 파일을 배포하지 않고, 방문자 기기에 있는 것만 쓴다 (docs/KOPUB.md).
      name: "kopub-switch",
      enforce: "pre",
      transform: (code, id) => (process.env.KOPUB_WEBFONT === "off" && id.endsWith("/src/style.css")
        ? code.replace(/, url\("[^"]*font-kopubworld[^"]*"\) format\("woff2"\)/g, "")
        : null),
    }, {
      name: "csp",
      apply: "build",
      transformIndexHtml: () => [
        { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: csp }, injectTo: "head-prepend" },
        { tag: "meta", attrs: { name: "referrer", content: "no-referrer" }, injectTo: "head-prepend" },
      ],
    }],
  };
});
