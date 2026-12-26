// 사이트 관리의 글꼴 추가: 불러올 수 없는 글꼴은 저장하지 않음, 추가·제거는 바로 저장, 글꼴 파일 업로드
// 빈 DB로 띄운 서버(./reset.sh, .dev.vars의 ADMIN_KEY)에 대고 돌립니다: node ui-fonts.js  (SHOTS=폴더 로 화면 저장, FONT=600KB가 넘는 ttf 파일)
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '';
const FONT = process.env.FONT || '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
const bytes = fs.readFileSync(FONT);
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const fails = async (fn, ...args) => { try { await api(fn, ...args); return ''; } catch (e) { return e.message; } };
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const saved = async () => (await api('apiPublic')).theme.fonts;
const face = (n, u) => `@font-face { font-family: '${n}'; src: ${u.map(x => `url('${x}')`).join(', ')}; }`;

(async () => {
  const tA = await signup('johndoe', 'pw-john-1'), tB = await signup('janedoe', 'pw-jane-1');
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (t, hash, opt) => {
    const ctx = await b.newContext(Object.assign({ viewport: { width: 1100, height: 900 } }, opt));
    await ctx.addInitScript(x => { localStorage.setItem('rp.token', x); }, t);
    const cors = { 'access-control-allow-origin': '*' };
    await ctx.route(u => !u.href.startsWith(BASE), r => r.abort('blockedbyclient')); // 방화벽
    await ctx.route('https://ok.test/**', r => {
      const u = r.request().url();
      if (/\.css$/.test(u)) return r.fulfill({ contentType: 'text/css', headers: cors, body: /dead/.test(u) ? "@font-face{font-family:'Dead Css';src:url(https://blocked.test/a.woff2)}" : "@font-face{font-family:'Css Font';src:url(https://ok.test/a.ttf)}" });
      if (/404/.test(u)) return r.fulfill({ status: 404, body: '' });
      if (/html/.test(u)) return r.fulfill({ body: '<html></html>', contentType: 'text/html', headers: cors });
      return r.fulfill({ body: bytes, contentType: 'font/ttf', headers: cors });
    });
    const P = await ctx.newPage();
    P.on('pageerror', e => errors.push(String(e)));
    await P.goto(BASE + hash);
    return P;
  };
  const A = await open(tA, '#/siteadmin');
  await A.waitForSelector('[name=font-src]');
  const add = async (src, fam) => {
    await A.fill('[name=font-src]', src); await A.fill('[name=font-family]', fam || '');
    await A.click('[data-act="font-add"]');
    await A.waitForFunction(() => { const x = document.querySelector('[data-act="font-add"]'); return x.textContent === '글꼴 추가'; });
    return A.textContent('#font-err');
  };
  const rows = () => A.$$eval('.font-row .font-name', e => e.map(x => x.textContent));

  // ── 1. 불러올 수 없는 글꼴 ──
  for (const [why, src, fam] of [
    ['막힌 파일 주소', face('Blocked', ['https://blocked.test/a.woff2'])],
    ['없는 파일(404)', face('Miss', ['https://ok.test/404.woff2'])],
    ['글꼴이 아닌 파일', face('Html', ['https://ok.test/html.woff2'])],
    ['막힌 CSS 주소', 'https://blocked.test/a.css', 'Blocked Css'],
    ['CSS는 되지만 글꼴 파일이 막힘', 'https://ok.test/dead.css', 'Dead Css'],
  ]) {
    const err = await add(src, fam);
    check('추가하지 않음: ' + why, /불러올 수 없어 추가하지 않았습니다/.test(err) && !(await rows()).length && !(await saved()).length, err);
  }
  if (SHOTS) await (await A.$('.font-add')).screenshot({ path: SHOTS + '/font-fail.png' });
  const wrong = await add('https://ok.test/good.css', 'Other');
  check('CSS에 없는 이름이면 들어 있는 이름을 알려 줌', /들어 있는 글꼴: Css Font/.test(wrong) && !(await saved()).length, wrong);

  // ── 2. 되는 글꼴은 [저장] 없이 바로 저장 ──
  await A.fill('[name="site-title"]', '저장 전 이름');
  check('파일 주소 추가(예전 브라우저용 eot는 건너뜀)', !(await add(face('File Font', ['https://ok.test/a.eot', 'https://ok.test/a.ttf']))) && (await saved()).length === 1 && (await saved())[0].files[0].url === 'https://ok.test/a.ttf', await saved());
  check('CSS 주소 추가', !(await add('https://ok.test/good.css', 'Css Font')) && (await saved()).length === 2);
  check('저장 전이던 다른 값은 그대로 남고 저장되지 않음', (await A.inputValue('[name="site-title"]')) === '저장 전 이름' && (await api('apiPublic')).theme.siteTitle === '');
  check('같은 이름은 거절', /이미 추가한/.test(await add(face('file font', ['https://ok.test/a.ttf']))));

  // ── 3. 파일 업로드 ──
  const up = async (name, buffer, fam) => {
    await A.fill('[name=font-family]', fam || '');
    await A.setInputFiles('[data-font-file]', { name, mimeType: 'font/ttf', buffer });
    await A.waitForFunction(() => document.querySelector('[data-act="font-add"]').textContent === '글꼴 추가');
    return A.textContent('#font-err');
  };
  check('글꼴이 아닌 파일은 거절', /글꼴로 읽을 수 없는/.test(await up('가짜.woff2', Buffer.from('hello world'))) && (await saved()).length === 2);
  check('8MB가 넘으면 거절', /8MB까지/.test(await up('큰.ttf', Buffer.alloc(8 * 1024 * 1024 + 1))));
  const e3 = await up('시험_글꼴(1).ttf', bytes);
  let s = await saved();
  check('업로드한 글꼴 추가(이름은 파일 이름에서)', !e3 && s.length === 3 && s[2].family === '시험_글꼴 1' && /^font:[0-9a-f]{24}$/.test(s[2].files[0].url), [e3, s]);
  const key = s[2].files[0].url.slice(5);
  const got = await fetch(BASE + 'font/' + key);
  check('받은 파일이 올린 것과 같음(조각 여러 개)', bytes.length > 600 * 1024 && Buffer.from(await got.arrayBuffer()).equals(bytes) && got.headers.get('content-type') === 'font/ttf');
  check('추가한 파일에는 덧붙일 수 없음', /업로드하지 못했습니다/.test(await fails('apiFontPut', tA, key, 2, 'AAAA')));
  check('글꼴이 아닌 조각·로그인 안 함은 서버도 거절', /만 업로드할 수/.test(await fails('apiFontPut', tA, '', 0, Buffer.from('<html>').toString('base64'))) && /^AUTH/.test(await fails('apiFontPut', 'x', '', 0, 'AAAA')));
  if (SHOTS) { await A.evaluate(() => document.querySelector('.font-list').scrollIntoView({ block: 'center' })); await A.screenshot({ path: SHOTS + '/font-list.png' }); }

  // ── 4. 상대가 꾸미기에서 고름 ──
  const B = await open(tB, '#/theme');
  await B.waitForSelector('select[name="f-body"]');
  check('상대 꾸미기의 글꼴 목록에 보임', (await B.$$eval('select[name="f-body"] optgroup[label="추가한 글꼴"] option', o => o.length)) === 3);
  await B.selectOption('select[name="f-body"]', { label: '시험_글꼴 1' });
  await B.waitForFunction(() => Array.from(document.fonts).some(f => /시험_글꼴 1/.test(f.family) && f.status === 'loaded'));
  check('업로드한 글꼴로 화면이 그려짐', true);
  await B.click('[data-act="theme-save"]');
  await B.waitForFunction(() => /저장된/.test(document.querySelector('#theme-state').textContent));

  // ── 5. 저장·제거 ──
  await A.click('[data-act="theme-save"]');
  await A.waitForFunction(() => /저장된/.test(document.querySelector('#theme-state').textContent));
  check('[저장]은 글꼴 목록을 건드리지 않음', (await saved()).length === 3 && (await api('apiPublic')).theme.siteTitle === '저장 전 이름');
  // 예전에 저장된, 불러올 수 없는 글꼴이 8개를 채운 사이트: 바로 제거되고 자리가 남
  const dead = i => ({ id: 'dead' + i, name: 'Dead' + i, family: 'Dead' + i, kind: 'file', files: [{ url: 'https://blocked.test/' + i + '.woff2' }] });
  for (let i = 0; i < 5; i++) await api('apiFontAdd', tB, dead(i));
  check('9개째는 서버도 거절', /8개까지/.test(await fails('apiFontAdd', tB, dead(9))));
  await A.reload(); await A.waitForSelector('.font-row');
  check('8개면 추가·업로드가 잠김', (await rows()).length === 8 && await A.$eval('[data-act="font-add"]', e => e.disabled) && await A.$eval('[data-font-file]', e => e.disabled));
  await A.click('[data-font-del="dead0"]'); await A.click('#modal [data-c="1"]');
  await A.waitForFunction(() => document.querySelectorAll('.font-row').length === 7);
  check('불러올 수 없는 글꼴도 제거되고 다시 추가할 수 있음', (await saved()).length === 7 && !(await A.$eval('[data-act="font-add"]', e => e.disabled)));
  s = await saved();
  await A.click(`[data-font-del="${s[2].id}"]`); await A.click('#modal [data-c="1"]');
  await A.waitForFunction(() => document.querySelectorAll('.font-row').length === 6);
  check('업로드한 글꼴을 제거하면 파일도 지움', (await fetch(BASE + 'font/' + key)).status === 404);
  check('그 글꼴을 고른 사람은 기본 글꼴로', (await api('apiBootstrap', tB, {})).myTheme.type.body.font === 'gowun-batang');

  // ── 6. 테마 파일로 불러온 글꼴 ──
  const cur = (await api('apiPublic')).theme;
  const theme = Object.assign({}, cur, { fonts: [cur.fonts[0], dead(8), { id: 'imp', name: 'Imp', family: 'Imp', kind: 'file', files: [{ url: 'https://ok.test/i.ttf' }] }] });
  await A.setInputFiles('#theme-import', { name: 't.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'rp-sns-theme', version: 1, theme })) });
  await A.waitForFunction(() => document.querySelectorAll('.font-row').length === 2);
  check('불러올 수 없는 글꼴은 빼고 알려 줌', /뺐습니다: Dead8/.test(await A.textContent('.toast')) && (await saved()).length === 6);
  check('불러온 테마를 저장하기 전에는 글꼴 추가를 막음', /먼저 저장하거나 되돌려/.test(await add(face('Zed', ['https://ok.test/z.ttf']))));
  await A.click('[data-act="theme-save"]');
  await A.waitForFunction(() => /저장된/.test(document.querySelector('#theme-state').textContent));
  check('저장하면 불러온 글꼴로 바뀜', (await saved()).map(f => f.family).join() === 'File Font,Imp', await saved());

  // ── 7. 휴대폰 너비, 관리 계정 ──
  const M = await open(tA, '#/siteadmin', { viewport: { width: 360, height: 740 } });
  await M.waitForSelector('.font-row');
  check('휴대폰에서 넘치지 않음', await M.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (SHOTS) { await M.evaluate(() => document.querySelector('.font-add').scrollIntoView({ block: 'center' })); await M.screenshot({ path: SHOTS + '/font-mobile.png' }); }
  const adm = (await api('apiAdminLogin', 'lychee-test-admin-key-2026')).token;
  check('관리 계정으로도 추가·제거', (await api('apiAdminSite', adm, 'apiFontAdd', [dead(7)])).theme.fonts.length === 3 && (await api('apiAdminSite', adm, 'apiFontRemove', ['dead7'])).theme.fonts.length === 2);
  check('화면 오류 없음', !errors.length, errors);
  await b.close();
  const ok = results.filter(Boolean).length;
  console.log(`\n${ok}/${results.length} 통과`);
  process.exit(ok === results.length ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
