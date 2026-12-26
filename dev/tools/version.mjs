// 리치 본체의 버전(src/version.js)을 올립니다. 설치한 사이트는 이 번호를 원본 저장소의 것과 비교해 새 버전을 알립니다(src/update.js).
// 본체 파일의 내용이 바뀌었을 때만 번호가 바뀝니다(오늘 날짜, 같은 날 다시 올리면 .2, .3 …).
// 사용: node dev/tools/version.mjs           번호 올리기(npm run site가 마지막에 실행)
//       node dev/tools/version.mjs --check   올려야 하는데 올리지 않았으면 오류로 끝남
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FILE = path.join(ROOT, 'src', 'version.js');
// 버전 파일 자신과, 설치한 플러그인에 따라 달라지는 파일은 빼고 셉니다
const SKIP = new Set(['src/version.js', 'src/plugins.gen.js', 'public/plugins.js', 'public/plugins.css']);

const files = [];
const walk = rel => {
  for (const e of fs.readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
    const p = rel + '/' + e.name;
    if (e.name.startsWith('.') || SKIP.has(p)) continue;
    if (e.isDirectory()) walk(p); else files.push(p);
  }
};
['src', 'public', 'migrations', 'tools'].forEach(walk);
const h = crypto.createHash('sha256');
for (const p of files.sort()) {
  let buf = fs.readFileSync(path.join(ROOT, p));
  if (p === 'public/index.html') buf = Buffer.from(buf.toString('utf8').replace(/(plugins\.(?:js|css)\?h=)[0-9a-f]*/g, '$1'));
  h.update(p + '\0' + buf.length + '\0').update(buf);
}
const hash = h.digest('hex').slice(0, 16);

const nums = v => v.split('.').map(Number);
const cmp = (a, b) => {
  const x = nums(a), y = nums(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d; }
  return 0;
};
const old = fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8') : '';
// 병합 충돌로 번호가 둘이면 큰 쪽에서 이어 올립니다
const have = [...old.matchAll(/VERSION = '([\d.]+)'/g)].map(m => m[1]).sort(cmp);
const hashes = [...old.matchAll(/내용 해시: ([0-9a-f]+)/g)].map(m => m[1]);
const last = have[have.length - 1] || '';
if (have.length === 1 && hashes.length === 1 && hashes[0] === hash) {
  console.log('버전 그대로: ' + last);
} else if (process.argv.includes('--check')) {
  console.error('본체 파일이 바뀌었는데 버전을 올리지 않았습니다. npm run site를 실행하세요.');
  process.exit(1);
} else {
  const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).split('-').map(Number).join('.'); // 한국 날짜
  let v = today;
  if (last && cmp(today, last) <= 0) {
    const n = nums(last);
    v = [n[0], n[1] || 0, n[2] || 0, (n[3] || 1) + 1].join('.');
  }
  fs.writeFileSync(FILE, `// 리치 본체의 버전. dev/tools/version.mjs가 고칩니다. 직접 고치지 마세요.
// 설치한 사이트가 원본 저장소의 이 파일을 읽어 새 버전이 있는지 확인합니다(src/update.js). 아래 줄의 모양을 바꾸지 마세요.
export const VERSION = '${v}';
// 내용 해시: ${hash}
`);
  console.log('버전: ' + (last || '없음') + ' → ' + v);
}
