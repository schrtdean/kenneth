// 편지 형식 플러그인과 둘만 보는 글(ctx.send): 세 멤버로
// - 도착 전: 받는 사람의 어떤 목록에도 없음, 보낸 사람 목록에는 예정 범위만(정확한 시각 없음), '예약 글'에는 섞이지 않음
// - 도착 후: 두 사람만 봄(셋째 멤버는 홈·타래·동기화·검색·내보내기·프로필·좋아요·북마크·구분 변경 모두 안 됨), 답장도 같은 두 사람
// - 수정·공개 링크 안 됨, 분실 처리, 걸리는 시간·거리 계산, 테마
// 플러그인을 plugins/에 넣어 묶고 빈 DB(계정 3개)로 띄운 뒤 돌리고, 끝나면 다시 비웁니다: node letter.mjs
import fs from 'fs';
import path from 'path';
import { webcrypto as wc } from 'crypto';
import { execSync, spawnSync } from 'child_process';

const BASE = 'http://127.0.0.1:8787';
const WORKER = '/home/claude/rp-cf/worker';
const SRC = '/home/claude/lychee-plugins/plugins/letter';
const PDIR = path.join(WORKER, 'plugins');
const results = [];
const check = (name, cond, extra) => { results.push(!!cond); console.log((cond ? '통과 ' : '실패 ') + name + (extra !== undefined && !cond ? '  ' + JSON.stringify(extra).slice(0, 500) : '')); };
const b64 = u => Buffer.from(u).toString('base64');
async function call(fn, ...args) {
  const r = await fetch(BASE + '/api', { method: 'POST', body: JSON.stringify({ fn, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(j.error);
  return j.value;
}
async function fails(fn, ...args) { try { await call(fn, ...args); return ''; } catch (e) { return e.message; } }
const L = (tok, fn, ...args) => call('apiPluginCall', tok, 'letter', fn, args);
const Lf = (tok, fn, ...args) => fails('apiPluginCall', tok, 'letter', fn, args);
async function signup(handle, pw) {
  const salt = b64(wc.getRandomValues(new Uint8Array(16)));
  const key = await wc.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const proof = b64(new Uint8Array(await wc.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(salt, 'base64'), iterations: 600000 }, key, 256)));
  return (await call('apiSignup', { handle, invite: 'lychee-test-invite-2026', salt, it: 600000, proof })).token;
}
const cleanPlugins = () => { for (const d of fs.readdirSync(PDIR)) if (d !== 'README.md') fs.rmSync(path.join(PDIR, d), { recursive: true, force: true }); };
const sleep = ms => new Promise(r => setTimeout(r, ms));

try {
  cleanPlugins();
  fs.cpSync(SRC, path.join(PDIR, 'letter'), { recursive: true });
  const bld = spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER, encoding: 'utf8' });
  if (bld.status !== 0) { console.log(bld.stderr); process.exit(1); }

  // ── 0. 시간·거리(서버 없이) ──
  const m = await import(path.join(SRC, 'server.js'));
  const seoul = { name: '서울', lat: 37.5665, lon: 126.978 }, busan = { name: '부산', lat: 35.1796, lon: 129.0756 }, paris = { name: '파리', lat: 48.8566, lon: 2.3522 }, tokyo = { name: '도쿄', lat: 35.6762, lon: 139.6503 };
  check('거리: 서울~부산 약 325km', Math.abs(m.distance(seoul, busan) - 325) < 5, m.distance(seoul, busan));
  const days = a => a.map(x => x / 1440);
  check('걸리는 시간 표', JSON.stringify([days(m.spanOf('slow', seoul, seoul)), m.spanOf('fast', seoul, seoul), days(m.spanOf('slow', seoul, busan)), days(m.spanOf('fast', seoul, tokyo)), days(m.spanOf('slow', seoul, tokyo)), days(m.spanOf('slow', seoul, paris)), days(m.spanOf('fast', seoul, paris))])
    === '[[1,3],[360,1440],[2,4],[2,3],[5,8],[6,12],[2,5]]');

  execSync('./reset.sh', { cwd: '/home/claude/rp-cf/test', stdio: 'ignore', env: Object.assign({}, process.env, { ACCOUNTS: '3' }) });
  const tA = await signup('aaa', 'pw-aaaaa-1'), tB = await signup('bbb', 'pw-bbbbb-1'), tC = await signup('ccc', 'pw-ccccc-1');
  const AU = (await call('apiSaveAu', tA, { name: '편지', view: 'skin:letter.mail' })).id;
  const V = { name: '가상', virtual: true };
  const base = { kind: 'slow', au: AU, to: 2, fromName: '에이', toName: '비' };

  // ── 1. 보내기 전 검사 ──
  check('위치를 고르지 않으면 거절', /보내는 사람의 위치/.test(await Lf(tA, 'send', { ...base, text: 'x', from: { name: '어딘가' }, dest: V })));
  check('가상의 위치는 시간 범위가 있어야 함', /최소와 최대/.test(await Lf(tA, 'send', { ...base, text: 'x', from: V, dest: seoul })));
  check('최소가 최대보다 크면 거절', /최소가 최대보다/.test(await Lf(tA, 'send', { ...base, text: 'x', from: V, dest: V, min: 5, max: 2 })));
  check('나에게는 못 보냄', /받는 멤버/.test(await Lf(tA, 'send', { ...base, to: 1, text: 'x', from: V, dest: V, min: 1, max: 1 })));
  check('빈 내용은 거절', /내용을 입력/.test(await Lf(tA, 'send', { ...base, text: ' ', from: V, dest: V, min: 1, max: 1 })));

  // ── 2. 도착 전 ──
  const revB = (await call('apiBootstrap', tB)).rev;
  const sent = await L(tA, 'send', { ...base, text: '비밀 편지 본문', from: V, dest: V, min: 1, max: 1, design: { paper: '#ABCDEF', pimg: '../x', pat: 'dots' } });
  const far = await L(tA, 'send', { ...base, text: '먼 편지', from: seoul, dest: paris });
  check('우편: 글 없이 예정 범위만 돌려줌', sent.id && !sent.post && sent.eta.length === 2 && Math.round((far.eta[1] - far.eta[0]) / 86400e3) === 6, { sent, far });
  const box = await L(tA, 'sent');
  check('보낸 편지 목록: 두 통, 정확한 시각(at) 없음', box.items.length === 2 && !JSON.stringify(box).includes('"at"') && box.items.every(x => x.eta), box);
  check('꾸미기는 정리해서 저장', (() => { const d = box.items.find(x => x.id === sent.id).letter.d; return d.paper === '#abcdef' && d.pimg === '' && d.pat === 'dots'; })());
  check('다른 멤버의 보낸 편지 목록에는 없음', (await L(tB, 'sent')).items.length === 0);
  check('예약 글 목록·수에는 섞이지 않음', (await call('apiScheduled', tA)).items.length === 0 && (await call('apiBootstrap', tA)).sched.wait === 0);
  check('예약 글 기능으로는 열거나 당기지 못함', /찾을 수 없/.test(await fails('apiPublishScheduled', tA, sent.id, false)) && /찾을 수 없/.test(await fails('apiCancelScheduled', tA, sent.id)));
  const pb = await call('apiPoll', tB, 0, revB, 0, 0, true);
  check('받는 사람: 도착 전에는 바뀐 것이 없음(동기화·알림·홈)', pb.rev === revB && !(await call('apiTimeline', tB, 0)).posts.length && !(await call('apiNotifications', tB, 0)).posts.length, pb);
  check('남의 편지는 분실 처리 못 함', /이미 도착했거나/.test(await Lf(tB, 'lose', far.id)));
  await L(tA, 'lose', far.id);
  check('분실 처리하면 목록에서 빠짐', (await L(tA, 'sent')).items.length === 1 && /이미 도착했거나/.test(await Lf(tA, 'lose', far.id)));

  // ── 3. 메신저: 바로, 둘만 ──
  const revC = (await call('apiBootstrap', tC)).rev;
  const msg = (await L(tA, 'send', { kind: 'msg', au: AU, to: 2, text: '메신저본문 안녕 @ccc', fromName: '에이', toName: '비' })).post;
  check('메신저는 바로 올라가고 자료가 붙음', msg.id && msg.priv && msg.ext.letter.k === 'msg' && msg.sentBy === 'letter', msg);
  check('본문에서 부른 셋째 멤버는 멘션에 넣지 않음', JSON.stringify(msg.mentions) === '[2]', msg.mentions);
  const seen = async tok => ({
    home: (await call('apiTimeline', tok, 0)).posts.some(p => p.id === msg.id), au: (await call('apiTimeline', tok, 0, AU)).posts.some(p => p.id === msg.id), boot: (await call('apiBootstrap', tok)).posts.some(p => p.id === msg.id),
    prof: (await call('apiUserPosts', tok, 1, 0)).posts.some(p => p.id === msg.id), notif: (await call('apiNotifications', tok, 0)).posts.some(p => p.id === msg.id),
    thread: !(await fails('apiThread', tok, msg.id)), exp: (await call('apiExportPage', tok)).posts.some(p => p.id === msg.id), search: JSON.stringify(await call('apiSearch', tok, '메신저본문')).includes('안녕'),
  });
  const sb = await seen(tB), sc = await seen(tC);
  check('받는 사람: 홈·구분·프로필·알림·타래·검색에 보임', Object.values(sb).every(Boolean), sb);
  check('셋째 멤버: 어디에도 없음', Object.values(sc).every(v => !v), sc);
  const pc = await call('apiPoll', tC, 0, revC, 0, 0, true);
  check('셋째 멤버: 동기화로도 오지 않음', !JSON.stringify(pc).includes('메신저본문') && !(pc.posts || []).length && !(pc.heads || []).length, pc);
  const block = [];
  for (const a of [['apiLike', tC, msg.id, true], ['apiBookmark', tC, msg.id, true], ['apiSaveThread', tC, msg.id, true], ['apiSetThreadAu', tC, msg.id, 0], ['apiSetPostEvent', tC, msg.id, { place: 'x' }], ['apiCreatePost', tC, '끼어들기', msg.id, 0, ''], ['apiSchedulePost', tC, Date.now() + 3600e3, '끼어들기', msg.id, 0, '']]) block.push([a[0], await fails(...a)]);
  check('셋째 멤버: 좋아요·북마크·보관·구분 변경·장소·답글·예약 답글 모두 안 됨', block.every(x => /찾을 수 없|없거나 삭제/.test(x[1])), block);
  check('셋째 멤버: 플러그인으로도 답장 못 함', /없거나 삭제/.test(await Lf(tC, 'send', { kind: 'msg', au: AU, replyTo: msg.id, text: '끼어들기' })));
  check('보낸 글은 수정·공개 링크 안 됨', /수정할 수 없/.test(await fails('apiEditPost', tA, msg.id, '고침', '')) && /공개 링크를 켤 수 없/.test(await fails('apiSetPublic', tA, msg.id, true)));

  // ── 4. 답장 ──
  const re = (await L(tB, 'send', { kind: 'msg', au: AU, replyTo: msg.id, text: '답장본문', fromName: '비', toName: '에이' })).post;
  check('답장은 받는 사람을 적지 않아도 상대에게', re.replyToId === msg.id && JSON.stringify(re.mentions) === '[1]' && (await call('apiThread', tA, msg.id)).posts.length === 2, re);
  const norm = await call('apiCreatePost', tB, '보통 답글', msg.id, 0, '');
  check('보통 답글도 둘만 보는 글', norm.priv && !!(await fails('apiThread', tC, norm.id)) && !(await call('apiTimeline', tC, 0)).posts.length, norm);
  await call('apiEditPost', tB, norm.id, '고친 답글 @ccc', '');
  check('고치면서 셋째 멤버를 불러도 알림이 가지 않음', !(await call('apiNotifications', tC, 0)).posts.length && !!(await fails('apiThread', tC, norm.id)));
  const npc = (await call('apiSaveNpc', tA, { name: '우체부', handle: 'postman' })).npc;
  const nm = (await L(tA, 'send', { kind: 'msg', au: AU, to: 2, npc: { id: npc.id }, text: 'NPC 편지', fromName: '우체부', toName: '비' })).post;
  const nr = (await L(tB, 'send', { kind: 'msg', au: AU, replyTo: nm.id, text: 'NPC에게 답장', fromName: '비', toName: '우체부' })).post;
  check('NPC에게 답장: 쓴 멤버가 드러나지 않고, 그 멤버에게는 알림', nr.userId === 2 && !nr.mentions.length && (await call('apiNotifications', tA, 0)).posts.some(p => p.id === nr.id), nr);
  check('지운 글은 받는 사람에게만 지워진 것으로', await (async () => { const r = (await call('apiBootstrap', tC)).rev; await call('apiDeletePost', tB, norm.id); const p = await call('apiPoll', tC, 0, r, 0, 0, true); return !(p.updated || []).length; })());

  // ── 5. 도착 ──
  let got = null;
  for (let i = 0; i < 50 && !got; i++) { got = (await call('apiTimeline', tB, 0)).posts.find(p => p.content === '비밀 편지 본문'); if (!got) await sleep(2000); }
  check('도착: 정한 때 이후에 올라감', got && got.createdAt >= sent.eta[0] - 1000 && got.createdAt < sent.eta[1] + 15000 && got.ext.letter.s < got.createdAt - 50000, got && [got.createdAt - sent.eta[0]]);
  check('도착하면 받는 사람의 알림에, 보낸 목록에서는 빠짐', got && (await call('apiNotifications', tB, 0)).posts.some(p => p.id === got.id) && (await L(tA, 'sent')).items.length === 0);
  check('도착한 편지도 셋째 멤버에게는 없음', got && !(await call('apiTimeline', tC, 0)).posts.length && !!(await fails('apiThread', tC, got.id)));

  // ── 6. 답장할 편지가 지워졌으면 새 타래로 ──
  const tmp = (await L(tB, 'send', { kind: 'msg', au: AU, to: 1, text: '지울 글' })).post;
  await L(tA, 'send', { ...base, to: 0, replyTo: tmp.id, text: '늦은 답장', from: V, dest: V, min: 1, max: 1 });
  await call('apiDeletePost', tB, tmp.id);
  let late = null;
  for (let i = 0; i < 50 && !late; i++) { late = (await call('apiTimeline', tB, 0)).posts.find(p => p.content === '늦은 답장'); if (!late) await sleep(2000); }
  check('원래 편지가 지워졌어도 새 타래로 도착하고 둘만 봄', late && !late.replyToId && late.priv && !(await call('apiTimeline', tC, 0)).posts.length, late);

  // ── 7. 테마·이미지 ──
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const up = await L(tA, 'upload', png);
  check('이미지 올리기', /^[a-f0-9]{24}\.png$/.test(up.name) && (await fetch(BASE + '/x/letter/f/' + up.name)).status === 200, up);
  const th = await L(tA, 'saveTheme', { name: '파랑', d: { paper: '#ddeeff', simg: up.name } });
  await L(tA, 'saveTheme', { id: th.id, name: '파랑', d: { paper: '#112233', simg: up.name } });
  const mine = await L(tA, 'themes');
  check('테마 저장·덮어쓰기, 다른 멤버에게는 없음', mine.list.length === 1 && mine.list[0].d.paper === '#112233' && mine.list[0].d.simg === up.name && (await L(tB, 'themes')).list.length === 0, mine);
  check('테마 삭제', (await L(tA, 'delTheme', th.id)).list.length === 0);

  // ── 8. 글꼴 ──
  const M = { kind: 'slow', au: AU, to: 2, from: V, dest: V, min: 60, max: 60, text: '글꼴' };
  await L(tA, 'setFont', AU, 'gowun');
  await L(tA, 'setFont', 'n' + npc.id, 'u:abc');
  await L(tA, 'send', M);
  await L(tA, 'send', { ...M, font: 'site' });
  await L(tA, 'send', { ...M, font: 'u:own' });
  await L(tA, 'send', { ...M, npc: { id: npc.id } });
  await L(tA, 'setFont', AU, '');
  await L(tA, 'send', { ...M, font: '"; color: red' });
  const fs5 = (await L(tA, 'sent')).items.slice(0, 5).map(x => x.letter.n || '').reverse();
  check('글꼴: 기본 글꼴, 사이트 글꼴, 편지마다 고른 글꼴, NPC의 기본 글꼴. 기본을 바꿔도 보낸 편지는 그대로', JSON.stringify(fs5) === JSON.stringify(['gowun', '', 'u:own', 'u:abc', '']), fs5);
  check('기본 글꼴은 사람마다 따로, 없는 구분은 거절', !Object.keys(await L(tB, 'fonts')).length && /구분/.test(await fails('apiPluginCall', tA, 'letter', 'setFont', ['999', 'gowun'])));

  // ── 9. 메신저 대화는 한 타래로 ──
  const AU2 = (await call('apiSaveAu', tA, { name: '편지2', view: 'skin:letter.mail' })).id;
  const T = async (tok, o) => (await L(tok, 'send', { kind: 'msg', au: AU2, text: '대화', ...o })).post;
  const m1 = await T(tA, { to: 2 }), m2 = await T(tB, { to: 1 }), m3 = await T(tA, { to: 2 });
  check('홈에서 보낸 메신저는 양쪽 모두 나누던 타래에', !m1.replyToId && m2.rootId === m1.id && m3.rootId === m1.id && m3.replyToId === m2.id, [m1.rootId, m2.rootId, m3.rootId, m3.replyToId]);
  const n1 = await T(tA, { to: 2, npc: { id: npc.id } }), n2 = await T(tA, { to: 2, npc: { id: npc.id } }), m4 = await T(tB, { to: 1 });
  check('NPC의 대화는 따로 이어지고, 상대가 홈에서 보낸 것은 거기로 가지 않음', n1.rootId === n1.id && n2.rootId === n1.id && m4.rootId === m1.id, [n1.id, n2.rootId, m4.rootId]);
  const c1 = await T(tC, { to: 1 }), o1 = await T(tA, { to: 2, au: AU });
  check('상대나 구분이 다르면 다른 타래', c1.rootId === c1.id && o1.rootId !== m1.id, [c1.rootId, o1.rootId]);
  await call('apiDeletePost', tA, m1.id);
  check('첫 메시지를 지워도 남은 대화에 이어짐', (await T(tA, { to: 2 })).rootId === m1.id);
  for (const p of (await call('apiThread', tA, m2.id)).posts.filter(p => !p.deleted)) await call('apiDeletePost', p.userId === 1 ? tA : tB, p.id);
  const fresh = await T(tA, { to: 2 });
  check('대화를 모두 지웠으면 새 타래, 그다음은 거기에', fresh.rootId === fresh.id && (await T(tB, { to: 1 })).rootId === fresh.id, fresh);
} finally {
  cleanPlugins();
  spawnSync('node', ['tools/build-plugins.mjs'], { cwd: WORKER });
}
const ok = results.filter(Boolean).length;
console.log(`\n${ok}/${results.length} passed`);
process.exit(ok === results.length ? 0 : 1);
