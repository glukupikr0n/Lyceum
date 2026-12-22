// 배포본에만 CSP를 넣는다. 로컬 주소는 Supabase 로컬 개발용.
const csp = "default-src 'self'; connect-src 'self' https://*.supabase.co http://127.0.0.1:*; object-src 'none'; base-uri 'none'; form-action 'self'";

export default {
  base: "./",
  plugins: [{
    name: "csp",
    apply: "build",
    transformIndexHtml: () => [{ tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content: csp }, injectTo: "head-prepend" }],
  }],
};
