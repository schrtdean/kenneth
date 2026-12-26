// 본문의 취소선 기호(--글자--)를 뺀 글. 화면 표시 규칙(JavaScript.html STRIKE_RE)과 같은 조건
const STRIKE_RE = /(^|[\s([{"'“‘「『《〈（*_])--(?=[^\s-])((?:[^\n-]|-(?!-))*?[^\s-])--(?![A-Za-z0-9>-])/g;
export const unstrike = t => String(t == null ? '' : t).replace(STRIKE_RE, '$1$2');
