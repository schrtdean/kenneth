// 구분 표시 순서 변경: 서버(순서·새 구분·지운 구분·빠진 번호·권한)와 화면(↑↓·끌기·취소·다른 멤버 화면·휴대폰)
// 빈 DB로 띄운 서버(./reset.sh)에 대고 돌립니다: node ui-au-order.js
const { chromium } = require(process.env.PLAYWRIGHT || '/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const BASE = process.env.BASE || 'http://127.0.0.1:8787/';
const SHOTS = process.env.SHOTS || '/tmp/shots-au-order';
require('fs').mkdirSync(SHOTS, { recursive: true });
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 400) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const names = list => list.map(a => a.name).join('');

(async () => {
  const tA = await signup('johndoe', 'pw-johndoe-1'), tB = await signup('janedoe', 'pw-janedoe-1');
  const id = {};
  const mk = async name => { const r = await api('apiSaveAu', tA, { name }); id[name] = r.id; return r.aus; };
  for (const n of ['A', 'B', 'C']) await mk(n);
  check('처음에는 만든 순서', names((await api('apiBootstrap', tA, {})).aus) === 'ABC');
  check('순서 변경', names(await api('apiOrderAus', tA, [id.C, id.A, id.B])) === 'CAB');
  check('다른 멤버에게도 같은 순서', names((await api('apiBootstrap', tB, {})).aus) === 'CAB');
  check('새 구분은 맨 뒤', names(await mk('D')) === 'CABD');
  check('이름을 바꿔도 순서 유지', names((await api('apiSaveAu', tB, { id: id.C, name: 'C' })).aus) === 'CABD');
  check('빠진 번호는 뒤에, 없는·겹친 번호는 무시', names(await api('apiOrderAus', tB, [id.D, 999, id.D, id.B, 'x'])) === 'DBCA');
  check('구분을 지워도 나머지 순서 유지', names(await api('apiDeleteAu', tA, id.C)) === 'DBA');
  check('지운 번호가 있어도 됨', names(await api('apiOrderAus', tA, [id.A, id.C, id.B, id.D])) === 'ABD');
  check('목록이 아니면 거절', await api('apiOrderAus', tA, 'x').then(() => false, e => /형식/.test(e.message)));
  check('로그인하지 않으면 거절', await api('apiOrderAus', 'bad', [id.B]).then(() => false, () => true));

  const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  const errors = [];
  const open = async (token, opt, hash) => {
    const P = await (await b.newContext(opt)).newPage();
    P.on('pageerror', e => errors.push(String(e)));
    await P.goto(BASE);
    await P.evaluate(t => localStorage.setItem('rp.token', t), token);
    await P.goto('about:blank'); await P.goto(BASE + (hash || ''));
    return P;
  };
  const tabs = P => P.$$eval('.au-tabs [data-act="home-au"]', els => els.map(e => e.textContent).join(' '));
  const rows = P => P.$$eval('.au-order li b', els => els.map(e => e.textContent).join(''));
  const cards = P => P.$$eval('#au-list .au-card h4', els => els.map(e => e.textContent).join(''));
  const saved = P => P.waitForFunction(() => document.querySelector('#modal').hidden);

  const Q = await open(tB, { viewport: { width: 1100, height: 860 } });
  await Q.waitForSelector('.au-tabs');
  const P = await open(tA, { viewport: { width: 1100, height: 860 }, deviceScaleFactor: 2 }, '#/aus');
  await P.click('[data-act="au-order"]');
  check('창에 지금 순서', (await rows(P)) === 'ABD', await rows(P));
  check('맨 위 ↑, 맨 아래 ↓는 꺼짐', (await P.$$eval('.au-order [data-move]', els => els.map(e => +e.disabled).join(''))) === '100001');
  await P.click(`.au-order li[data-id="${id.D}"] [data-move="-1"]`);
  check('↑로 한 칸 위로, 초점 유지', (await rows(P)) === 'ADB' && await P.evaluate(d => document.activeElement.closest('li').dataset.id === String(d), id.D));
  await P.keyboard.press('Enter');
  check('키보드로 맨 위까지, 초점은 ↓로', (await rows(P)) === 'DAB' && await P.evaluate(() => document.activeElement.dataset.move === '1'));
  await P.screenshot({ path: SHOTS + '/desktop.png' });
  await P.click('#au-order-form [data-act="close"]');
  check('취소하면 그대로', (await cards(P)) === 'ABD' && names((await api('apiBootstrap', tA, {})).aus) === 'ABD');

  await P.click('[data-act="au-order"]');
  const box = async n => (await P.$(`.au-order li[data-id="${id[n]}"] .au-order-grip`)).boundingBox();
  const from = await box('A'), to = await box('D');
  await P.mouse.move(from.x + 15, from.y + 15);
  await P.mouse.down();
  await P.mouse.move(to.x + 15, to.y + to.height - 4, { steps: 8 });
  await P.mouse.up();
  check('끌어서 맨 아래로', (await rows(P)) === 'BDA' && !(await P.$('.au-order .is-drag')), await rows(P));
  await P.click('#au-order-form [type=submit]');
  await saved(P);
  check('저장하면 구분 화면도 바뀜', (await cards(P)) === 'BDA', await cards(P));
  await P.click('.rail [data-nav="home"]');
  await P.waitForSelector('.au-tabs');
  check('홈 탭 순서(전체·기본은 앞에)', (await tabs(P)) === '전체 기본 B D A', await tabs(P));
  await Q.waitForFunction(() => /B\s*D\s*A/.test(document.querySelector('.au-tabs').textContent), null, { timeout: 20000 }).catch(() => {});
  check('열려 있던 다른 멤버 화면에도 반영', (await tabs(Q)) === '전체 기본 B D A', await tabs(Q));

  // 창을 연 사이에 다른 멤버가 구분을 만듦
  await P.click('.rail [data-nav="aus"]');
  await P.click('[data-act="au-order"]');
  await mk('E');
  await P.click(`.au-order li[data-id="${id.A}"] [data-move="-1"]`);
  await P.click('#au-order-form [type=submit]');
  await saved(P);
  check('그사이 생긴 구분은 뒤에', (await cards(P)) === 'BADE', await cards(P));

  // 휴대폰: 손가락으로 끌기
  const M = await open(tA, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, '#/aus');
  await M.click('[data-act="au-order"]');
  check('휴대폰 너비에서 넘치지 않음', await M.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const cdp = await M.context().newCDPSession(M);
  const g = async n => { const r = await (await M.$(`.au-order li[data-id="${id[n]}"] .au-order-grip`)).boundingBox(); return { x: r.x + 15, y: r.y + r.height / 2 }; };
  const s = await g('E'), t = await g('B');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [s] });
  for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: s.x, y: s.y + (t.y - 6 - s.y) * i / 8 }] });
  await M.screenshot({ path: SHOTS + '/mobile.png' });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  check('손가락으로 끌어 맨 위로', (await rows(M)) === 'EBAD', await rows(M));
  await M.click('#au-order-form [type=submit]');
  await saved(M);
  check('휴대폰에서 저장', names((await api('apiBootstrap', tB, {})).aus) === 'EBAD');

  for (const n of ['E', 'B', 'A']) await api('apiDeleteAu', tA, id[n]);
  await M.goto('about:blank'); await M.goto(BASE + '#/aus');
  await M.waitForFunction(() => document.querySelectorAll('.au-card').length === 1);
  check('구분이 하나면 단추 없음', !(await M.$('[data-act="au-order"]')));
  check('화면 오류 없음', !errors.length, errors);
  await b.close();
  console.log(`${results.filter(Boolean).length}/${results.length}`);
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
