// 취소선 --글자--: 화면(JavaScript.html)·서버(src/marks.js)·lite(Code.gs) 규칙. 서버 없이 돌립니다: node dev/test/strike-unit.mjs
import fs from 'node:fs';
import { unstrike } from '../../src/marks.js';

const read = n => fs.readFileSync(new URL('../src/' + n, import.meta.url), 'utf8');
const js = read('JavaScript.html'), gs = read('Code.gs');
const cut = (s, from, to) => { const i = s.indexOf(from); return s.slice(i, s.indexOf(to, i)); };
const { renderText, plainText } = new Function(
  "const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;');" +
  "const goneText = t => t; const byHandle = h => (h === 'janedoe' ? { id: 2, handle: 'janedoe', color: '#123456' } : null);" +
  cut(js, 'const TOKEN_RE', '/** 내용 경고. 예전에') + 'return { renderText, plainText };')();
const plainEm_ = new Function(cut(gs, 'function plainEm_(t)', '// ─────') + 'return plainEm_;')();

let ok = 0, n = 0;
const check = (name, got, want) => { n++; if (got === want) ok++; else console.log('FAIL ' + name + '\n  결과 ' + got + '\n  기대 ' + want); };
const html = t => renderText(t).replace(/<button[^>]*>(.*?)<\/button>/g, '[$1]').replace(/<a [^>]*>(.*?)<\/a>/g, '[$1]');

for (const [src, want] of [
  ['--취소--', '<s>취소</s>'],
  ['--가--', '<s>가</s>'],
  ['앞 --취소한 글자--는 뒤', '앞 <s>취소한 글자</s>는 뒤'],
  ['--하나-- --둘--', '<s>하나</s> <s>둘</s>'],
  ['첫 줄\n--둘째 줄--', '첫 줄\n<s>둘째 줄</s>'],
  ['(--괄호--) "--따옴표--"', '(<s>괄호</s>) &quot;<s>따옴표</s>&quot;'],
  ['--2026-12-26--', '<s>2026-12-26</s>'],
  ['**--굵게--**', '<strong><s>굵게</s></strong>'],
  ['--**굵게**--', '<s><strong>굵게</strong></s>'],
  ['__--기울임--__', '<em><s>기울임</s></em>'],
  ['--__기울임__--', '<s><em>기울임</em></s>'],
  ['**앞 --가운데-- 뒤**', '<strong>앞 <s>가운데</s> 뒤</strong>'],
  ['**앞 --가운데** 뒤--', '**앞 <s>가운데** 뒤</s>'],
  ['--@janedoe https://a.com/b--', '<s>[@janedoe] [a.com/b]</s>'],
  ['--<b>--', '<s>&lt;b&gt;</s>'],
]) {
  check(src, html(src), want);
  check('기호 뺀 글: ' + src, plainText(src).includes('--'), false);
  check('서버: ' + src, unstrike(src).includes('--'), false);
  check('lite: ' + src, plainEm_(src).includes('--'), false);
}
// 그대로 보여야 하는 것
for (const src of ['---', '-----', '--', '----', '--- 구분 ---', '-- 빈칸 --', '그는--그러니까--말했다', '글쎄-- 아니--', '말했다.--그리고--',
  'a --> b --> c', '--a --b', '--첫 줄\n둘째 줄--', 'i-- j--', '--a--b', '-글자-']) {
  check('그대로: ' + src, html(src), src.replace(/>/g, '&gt;'));
  check('서버 그대로: ' + src, unstrike(src), src);
  check('lite 그대로: ' + src, plainEm_(src), src);
}
check('주소 속 --는 그대로', html('https://a.com/x--y--z'), '[a.com/x--y--z]');
check('굵게·기울임은 그대로', html('**굵게** __기울임__이야 a__b__c'), '<strong>굵게</strong> <em>기울임</em>이야 a__b__c');
const t0 = Date.now();
html('--가 '.repeat(20000)); html('**--가-- '.repeat(5000));
check('긴 글도 빠르게', Date.now() - t0 < 3000, true);
console.log(`${ok}/${n} 통과`);
process.exit(ok === n ? 0 : 1);
