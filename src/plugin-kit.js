// 플러그인 서버 코드가 함께 쓰는 도구. 플러그인에는 ctx로 넘깁니다(plugins.js의 pluginCtx)
// 플러그인마다 같은 함수를 베껴 두지 않도록 여기에 모읍니다. 바꾸면 이 도구를 쓰는 모든 플러그인의 저장 값이 달라지므로 조심합니다.

/** 한 줄 글자: 줄바꿈·제어 문자를 빈칸으로, 앞뒤 빈칸을 빼고 max자까지 */
export function line(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
}
/** 여러 줄 글자: 줄바꿈을 \n으로 맞추고, 빈 줄은 두 줄까지만 이어지게, 앞뒤 빈칸을 빼고 max자까지 */
export function text(v, max) {
  return String(v == null ? '' : v).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, '').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, max);
}
/** 이미지 주소: 비었으면 '', 틀리면 오류. CSS(url(…))에 넣어도 되게 따옴표·괄호·세미콜론·중괄호·역슬래시를 막습니다. what: 오류 문구의 이름 */
export function imageUrl(v, what) {
  v = String(v == null ? '' : v).trim();
  if (!v) return '';
  if (v.length > 500 || !/^https:\/\/[^\s"'<>()\\;{}`]+$/.test(v)) throw new Error(`${what || '이미지'} 주소는 https://로 시작하고 따옴표·괄호·공백이 없어야 합니다.`);
  return v;
}
