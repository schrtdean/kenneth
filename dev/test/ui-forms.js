// 폼에서 되풀이되는 일: 이미지 업로드 단추, 색 고르기, 저장 오류(본체와 코드 플러그인이 함께 쓰는 함수)
// 플러그인을 plugins/에 넣어 묶고 빈 DB로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node ui-forms.js
// 이미지 올리기(구글 도우미)는 흉내로 답합니다
const { chromium } = require('/opt/npm-tools/node_modules/playwright');
const nodeCrypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const BASE = 'http://127.0.0.1:8787/';
const WORKER = '/home/claude/rp-cf/worker';
const PDIR = path.join(WORKER, 'plugins');
const SRC = '/home/claude/lychee-plugins/plugins';
const PNG = { name: 'a.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGMwTpsJRwzEcQDrIxMhwmPP/AAAAABJRU5ErkJggg==', 'base64') };
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (!cond && extra !== undefined ? '  ' + JSON.stringify(extra).slice(0, 300) : '')); };
const api = (fn, ...args) => fetch(BASE + 'api', { method: 'POST', body: JSON.stringify({ fn, args }) }).then(r => r.json()).then(j => { if (!j.ok) throw new Error(j.error); return j.value; });
const signup = async (handle, pw) => { const salt = nodeCrypto.randomBytes(16).toString('base64'); return (await api('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof: nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt, 'base64'), 600000, 32, 'sha256').toString('base64') })).token; };
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };

(async () => {
  cleanPlugins();
  for (const id of ['dday', 'timeline', 'char-profile']) fs.cpSync(SRC + '/' + id, path.join(PDIR, id), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }
  execFileSync('bash', [path.join(__dirname, 'reset.sh')], { stdio: 'ignore' });
  let code = 1;
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
  try {
    const t = await signup('johndoe', 'pw-johndoe-1');
    const AU = (await api('apiSaveAu', t, { name: '구분 1', chat: false })).id;
    const ctx = await b.newContext({ viewport: { width: 1100, height: 900 }, serviceWorkers: 'block', bypassCSP: true });
    await ctx.addInitScript(x => localStorage.setItem('rp.token', x), t);
    const P = await ctx.newPage();
    P.setDefaultTimeout(8000);
    const errors = [];
    P.on('pageerror', e => errors.push(String(e)));
    const ups = [];
    let fail = false, gate = null;
    // 서버가 주는 도우미 이용표와 도우미의 답을 흉내 냅니다
    await P.route('**/api', r => {
      const j = JSON.parse(r.request().postData() || '{}');
      if (j.fn !== 'apiHelperTicket') return r.continue();
      ups.push(j.args[2].kind);
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, value: { url: 'https://script.google.com/exec', kind: 'image', ts: 1, data: '', sig: 'x' } }) });
    });
    await P.route('https://script.google.com/**', async r => {
      const n = ups.length;
      if (gate) await gate;
      return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify(fail ? { ok: false, error: '시험 오류' } : { ok: true, value: 'https://example.com/up' + n + '.png' }) });
    });
    const open = async (hash, sel) => { await P.goto(BASE + hash); await P.reload(); await P.waitForSelector(sel); };
    /** 업로드 단추 하나: 올리는 동안 글자가 바뀌고, 끝나면 되돌아오고 주소가 들어감. 실패하면 알림만 */
    const upload = async (name, input, target, kind) => {
      const label = () => P.$eval(input, e => e.closest('.file-btn').firstChild.textContent);
      const before = await label(), n = ups.length;
      let go; gate = new Promise(res => { go = res; });
      await P.setInputFiles(input, PNG);
      await P.waitForFunction(s => document.querySelector(s).closest('.file-btn').firstChild.textContent === '업로드 중…', input);
      go(); gate = null;
      await P.waitForFunction(([s, l]) => document.querySelector(s).closest('.file-btn').firstChild.textContent === l, [input, before]);
      check(name + ': 올리면 주소가 들어감', ups.length === n + 1 && ups[n] === kind && await P.inputValue(target) === `https://example.com/up${n + 1}.png` && await P.$eval(input, e => e.files.length) === 0, [ups, await P.inputValue(target)]);
      fail = true;
      await P.setInputFiles(input, PNG);
      await P.waitForFunction(() => { const e = document.querySelector('#toast'); return !e.hidden && /시험 오류/.test(e.textContent); });
      await P.waitForFunction(([s, l]) => document.querySelector(s).closest('.file-btn').firstChild.textContent === l, [input, before]);
      check(name + ': 실패하면 알리고 앞의 주소는 그대로', await P.inputValue(target) === `https://example.com/up${n + 1}.png`);
      fail = false;
    };
    const pressed = f => P.$$eval(f + ' .swatch[aria-pressed="true"]', els => els.map(e => e.dataset.color || 'custom').join());
    const swatches = async (name, f) => {
      await P.click(f + ' button.swatch:nth-of-type(2)');
      const c = await P.$eval(f + ' button.swatch:nth-of-type(2)', e => e.dataset.color);
      const one = await pressed(f);
      await P.$eval(f + ' [data-custom-color]', e => { e.value = '#123456'; e.dispatchEvent(new Event('input', { bubbles: true })); });
      check(name + ': 색 단추와 직접 선택은 하나만 눌림', one === c && await pressed(f) === 'custom' && await P.$eval(f + ' .swatch-custom', e => e.style.getPropertyValue('--sw')) === '#123456', [one, c]);
    };

    // 1) 본체
    await open('#/settings/profile', '#profile-form');
    await upload('프로필 이미지', '#profile-form [data-upload=avatar]', '#profile-form [name=avatarUrl]', 'avatar');
    await upload('헤더 이미지', '#profile-form [data-upload=header]', '#profile-form [name=headerUrl]', 'header');
    await swatches('프로필', '#profile-form');
    await P.click('#profile-form [type=submit]');
    await P.waitForTimeout(800);
    const me = (await api('apiBootstrap', t, {})).users.find(u => u.handle === 'johndoe');
    check('프로필: 직접 고른 색과 이미지로 저장', me.color === '#123456' && /example\.com/.test(me.avatarUrl) && /example\.com/.test(me.headerUrl), me);
    await open('#/aus', '[data-act=au-persona]');
    await P.click('[data-act=au-persona]');
    await P.waitForSelector('#persona-form');
    await upload('구분별 프로필', '#persona-form [data-ps-upload]', '#persona-form [name=avatarUrl]', 'avatar');
    await swatches('구분별 프로필', '#persona-form');
    await open('#/aus', '#npc-sec [data-act="npc-new"]');
    await P.click('#npc-sec [data-act="npc-new"]');
    await P.waitForSelector('#npc-form');
    await upload('NPC', '#npc-form [data-npc-upload]', '#npc-form [name=avatarUrl]', 'avatar');
    await swatches('NPC', '#npc-form');
    await open('#/home', '.home-composer [data-npc-toggle]');
    await P.click('.home-composer [data-npc-toggle]');
    await P.click('[data-npc-once]');
    await P.waitForSelector('.npc-once');
    await upload('이번 글만 쓸 이름', '.npc-once [data-once-upload]', '.npc-once [name=avatarUrl]', 'avatar');
    await P.click('.npc-once button.swatch:nth-of-type(2)');
    check('이번 글만 쓸 이름: 색은 하나만 눌림', (await P.$$('.npc-once .swatch[aria-pressed="true"]')).length === 1);
    // 올린 뒤 글쓰기 칸 비우기(내용 경고 포함)
    await open('#/home', '.home-composer textarea');
    await P.click('.home-composer [data-cw-toggle]');
    await P.fill('.home-composer [name=cw]', '경고');
    await P.fill('.home-composer textarea', '본문');
    await P.click('.home-composer [type=submit]');
    await P.waitForSelector('#feed .post');
    check('올린 뒤 본문·내용 경고 칸을 비우고 닫음', await P.$eval('.home-composer textarea', x => { const f = x.form; return  f.elements.content.value === '' && f.elements.cw.value === '' && f.querySelector('.cw-field').hidden && f.querySelector('[data-cw-toggle]').getAttribute('aria-pressed') === 'false'; }));
    check('쓰던 글도 지움', await P.evaluate(() => !Object.keys(localStorage).some(k => /draft/.test(k) && localStorage.getItem(k))));
    await open('#/backup', '.backup-table');
    check('백업 화면: 형식마다 두 단추', (await P.$$('.backup-table tr')).length > 0 && (await P.$$('.backup-table [data-to=drive]')).length === (await P.$$('.backup-table tr')).length);

    // 2) 플러그인
    const pop = '#modal .pl-modal ';
    await open('#/x/dday/list/' + AU, '.dd-add');
    check('구분 고르기: 기본 구분과 구분 1, 지금 구분이 골라짐', await P.$eval('.dd-au select', s => Array.from(s.options).map(o => o.textContent).join() === '기본 구분,구분 1') && await P.inputValue('.dd-au select') === String(AU));
    await P.click('.dd-add');
    await upload('디데이', pop + '[name=file]', pop + '[name=image]', 'background');
    await P.click(pop + '[type=submit]');
    await P.waitForFunction(s => /이름/.test(document.querySelector(s).textContent), pop + '.form-err');
    check('디데이: 저장 오류를 보이고 단추가 다시 눌림', !(await P.$eval(pop + '[type=submit]', e => e.disabled)));
    await P.fill(pop + '[name=title]', '제목');
    await P.click(pop + '[type=submit]');
    await P.waitForSelector('.dd-items [data-dd]');
    check('디데이: 고치면 저장되고 창이 닫힘', await P.$eval('#modal', e => e.hidden));
    await open('#/x/dday/list', '.dd-add');
    check('주소에 구분이 없으면 마지막에 본 구분', await P.inputValue('.dd-au select') === String(AU));
    await open('#/x/dday/list/999', '.dd-add');
    check('없는 구분이면 기본 구분', await P.inputValue('.dd-au select') === '0');
    await open('#/x/timeline/list/' + AU, '.tl-add');
    await P.click('.tl-add');
    const err = async () => { await P.click(pop + '[type=submit]'); return [await P.textContent(pop + '.form-err'), await P.evaluate(() => document.activeElement.name)].join('|'); };
    const e1 = await err();
    await P.fill(pop + '[name=title]', '사건');
    const e2 = await err();
    await P.fill(pop + '[name=year]', '10');
    await P.selectOption(pop + '[name=day]', '3');
    const e3 = await err();
    await P.selectOption(pop + '[name=month]', '2');
    await P.fill(pop + '[name=post]', '글');
    const e4 = await err();
    check('연표: 틀린 칸마다 안내하고 그 칸으로 옮겨 감', /제목.*\|title$/.test(e1) && /연도.*\|year$/.test(e2) && /월도.*\|month$/.test(e3) && /관련 글.*\|post$/.test(e4), [e1, e2, e3, e4]);
    const pid = Number(await api('apiCreatePost', t, '글', 0, AU, '').then(p => p.id));
    await P.fill(pop + '[name=post]', BASE + '#/post/' + pid);
    await P.click(pop + '[type=submit]');
    await P.waitForSelector('.tl-ev [data-open="' + pid + '"]');
    check('연표: 글 주소로 관련 글을 저장', /10년 2월 3일/.test(await P.textContent('.tl-when')));
    await open('#/x/char-profile/card/' + AU + '/1', '[data-x="edit"]');
    await P.click('[data-x="edit"]');
    await upload('간단 프로필', pop + '[name=file]', pop + '[name=image]', 'avatar');
    await P.click(pop + '[type=submit]');
    await P.waitForSelector('.cp-card .cp-img', { state: 'attached' });
    check('간단 프로필: 올린 이미지로 저장', /example\.com/.test(await P.getAttribute('.cp-img', 'src')));
    check('화면 오류 없음', !errors.length, errors);
    code = results.every(Boolean) ? 0 : 1;
  } catch (e) { console.log(e); }
  await b.close();
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
  console.log(`${results.filter(Boolean).length}/${results.length} 통과`);
  process.exit(code);
})();
