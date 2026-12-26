// 예약 글(GitHub판): 정한 시각에 작업용 Durable Object(Job)의 알람이 올립니다.
// 올릴 때 답글을 달 글이 지워졌거나 NPC가 없어졌으면 올리지 않고 '못 올림'으로 남겨, 쓴 사람에게 앱 알림을 보냅니다.
// 사진은 예약하는 순간 media_files.post_id = -예약번호로 붙여 두어 하루 정리 작업이 지우지 않습니다.
import { cleanText, cleanLine, CW_MAX, publicError } from './util.js';
import { q, first, all, batch, BUMP_REV, nextSeq, assertOpen } from './db.js';
import { enc, dec } from './crypto.js';
import { auth } from './accounts.js';
import { cleanMedia, trackedKeys, checkOwned, dropMedia } from './media.js';
import { cleanNpcPick, hiddenFor } from './npcs.js';
import { cleanEvent } from './events.js';
import { createPost } from './posts.js';
import { makeCtx, afterWrite } from './context.js';
import { ensureSchema } from './schema.js';
import { notifyFromPlugin } from './notify.js';

export const SCHED_MAX = 100;            // 한 사람이 기다리게 둘 수 있는 예약 글
const MIN_AHEAD = 60 * 1000;             // 1분 뒤부터
const MAX_AHEAD = 366 * 24 * 3600 * 1000; // 1년 안
const PER_RUN = 5;                       // 알람 한 번에 올리는 글(데이터베이스 호출 한도 안에서)

export function schedStub(env) { return env.JOB.get(env.JOB.idFromName('job')); }

function cleanAt(at, env) {
  const t = Number(at) || 0;
  const now = Date.now();
  // 시험용(.dev.vars의 DEV_ALLOW_LOCAL과 DEV_SCHED_MIN_MS): 몇 초 뒤로도 예약
  const min = env && env.DEV_ALLOW_LOCAL && Number(env.DEV_SCHED_MIN_MS) > 0 ? Number(env.DEV_SCHED_MIN_MS) : MIN_AHEAD - 5000;
  if (!(t > now + min)) throw new Error('예약 시각은 지금부터 1분 뒤 이후로 정해 주세요.');
  if (t > now + MAX_AHEAD) throw new Error('예약은 1년 안으로만 할 수 있습니다.');
  return Math.round(t);
}
async function readData(env, r) {
  try { return JSON.parse(await dec(env, r.data, 'sched:' + r.id)) || {}; } catch (e) { return {}; }
}
async function publicItem(env, r) {
  const d = await readData(env, r);
  const out = {
    id: Number(r.id), at: Number(r.at), replyTo: Number(r.reply_to) || 0, au: Number(r.au) || 0,
    content: String(d.content || ''), cw: String(d.cw || ''), media: Array.isArray(d.media) ? d.media : [], state: String(r.state || 'wait'),
    createdAt: Number(r.created_at) || 0,
  };
  if (d.npc) out.npc = d.npc;
  if (d.event) out.event = d.event;
  if (r.error) out.error = String(r.error);
  return out;
}
const MY_SQL = "SELECT * FROM scheduled WHERE user_id = ? AND state != 'done' AND kind = '' ORDER BY at, id";
/** 내 예약 글 수 { wait, fail } (처음 받을 때·실시간) */
export async function schedCounts(env, uid) {
  const rows = await all(env, "SELECT state, COUNT(*) AS n FROM scheduled WHERE user_id = ? AND kind = '' GROUP BY state", uid);
  const out = { wait: 0, fail: 0 };
  rows.forEach(r => { if (r.state === 'fail') out.fail = Number(r.n); else out.wait += Number(r.n); });
  return out;
}

/** 알람을 이 시각(또는 더 이르게)으로. url: 알림에 쓸 사이트 주소 */
async function arm(c, at) {
  try { await schedStub(c.env).armSched(at, c.req && c.req.url ? String(c.req.url) : ''); } catch (e) { console.error('예약 알람', e && e.stack ? e.stack : e); }
}

/** 예약하기. 올리는 글과 같은 칸(본문·답글 대상·구분·CW·사진·NPC) */
export async function apiSchedulePost(c, token, at, content, replyToId, auIdArg, cw, mediaArg, npcArg, eventArg) {
  const env = c.env;
  at = cleanAt(at, env);
  content = cleanText(content, c.conf.maxPost, '글');
  const media = cleanMedia(mediaArg);
  if (!content.trim() && !media.length) throw new Error('내용을 입력해 주세요.');
  cw = cleanLine(cw, CW_MAX, 'CW 문구');
  const npc = cleanNpcPick(npcArg);
  replyToId = Number(replyToId) || 0;
  const event = replyToId ? null : cleanEvent(eventArg) || null;
  const me = await auth(c, token, th => [
    q(env, 'SELECT * FROM posts WHERE id = ?', replyToId),
    q(env, "SELECT COUNT(*) AS n FROM sessions s JOIN scheduled d ON d.user_id = s.user_id WHERE s.token_hash = ? AND d.state != 'done' AND d.kind = ''", th),
    ...(npc && npc.id ? [q(env, 'SELECT id, deleted FROM npcs WHERE id = ?', npc.id)] : []),
  ]);
  const [prow, cnt, nrow] = c.extra;
  if (Number(cnt[0].n) >= SCHED_MAX) throw new Error(`예약 글은 ${SCHED_MAX}개까지 둘 수 있습니다.`);
  let au = Number(auIdArg) || 0;
  if (replyToId) {
    const r = prow[0];
    if (!r || Number(r.deleted) || hiddenFor(r, me.id)) throw new Error('답글을 달 글이 없거나 삭제되었습니다.');
    au = Number(r.au) || 0;
  }
  if (npc && npc.id && (!nrow[0] || Number(nrow[0].deleted))) throw new Error('고른 NPC가 없거나 삭제되었습니다. 다른 NPC를 골라 주세요.');
  const keys = await trackedKeys(env, media);
  if (keys.length) await checkOwned(env, keys, me.id, 0);
  await q(env, "INSERT OR IGNORE INTO counters (k, n) VALUES ('sched_seq', (SELECT IFNULL(MAX(id), 0) FROM scheduled))").run();
  const id = await nextSeq(env, 'sched_seq');
  const now = Date.now();
  const data = await enc(env, JSON.stringify({ content, cw, media, npc, event }), 'sched:' + id);
  const stmts = [q(env, 'INSERT INTO scheduled (id, user_id, at, reply_to, au, data, created_at, updated_at, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, \'wait\')', id, me.id, at, replyToId, au, data, now, now)];
  if (keys.length) stmts.push(q(env, `UPDATE media_files SET post_id = ? WHERE key IN (${keys.map(() => '?').join(',')}) AND user_id = ? AND post_id = 0`, -id, ...keys, me.id));
  await batch(env, stmts);
  await arm(c, at);
  return { item: await publicItem(env, { id, at, reply_to: replyToId, au, data, created_at: now, state: 'wait' }), counts: await schedCounts(env, me.id) };
}

/** 내 예약 글(기다리는 것·못 올린 것) */
export async function apiScheduled(c, token) {
  const me = await auth(c, token);
  const rows = await all(c.env, MY_SQL, me.id);
  const items = await Promise.all(rows.map(r => publicItem(c.env, r)));
  // 알람이 늦었으면(오래 쉰 뒤 등) 지금 한 번 깨웁니다
  if (rows.some(r => r.state === 'wait' && Number(r.at) < Date.now() - 60000)) await arm(c, Date.now());
  return { items, counts: await schedCounts(c.env, me.id) };
}

async function mine(c, token, id) {
  const me = await auth(c, token, [q(c.env, 'SELECT * FROM scheduled WHERE id = ?', Number(id) || 0)]);
  const r = c.extra[0][0];
  if (!r || Number(r.user_id) !== me.id || r.state === 'done' || r.kind) throw new Error('예약 글을 찾을 수 없습니다. 이미 올라갔거나 취소되었을 수 있습니다.');
  if (r.state === 'busy') throw new Error('지금 올리는 중인 예약 글입니다. 잠시 뒤 다시 확인해 주세요.');
  return { me, r };
}

/** 예약 글 고치기(시각·본문·CW). 못 올린 글을 고치면 다시 기다림으로 */
export async function apiEditScheduled(c, token, id, at, content, cw) {
  const env = c.env;
  const { me, r } = await mine(c, token, id);
  at = cleanAt(at, env);
  const d = await readData(env, r);
  content = cleanText(content, c.conf.maxPost, '글');
  if (!content.trim() && !(d.media || []).length) throw new Error('내용을 입력해 주세요.');
  cw = cleanLine(cw, CW_MAX, 'CW 문구');
  const data = await enc(env, JSON.stringify(Object.assign({}, d, { content, cw })), 'sched:' + r.id);
  const now = Date.now();
  const res = await q(env, "UPDATE scheduled SET at = ?, data = ?, updated_at = ?, state = 'wait', error = '' WHERE id = ? AND user_id = ? AND state IN ('wait', 'fail') RETURNING id", at, data, now, r.id, me.id).all();
  if (!(res.results || []).length) throw new Error('예약 글을 찾을 수 없습니다. 이미 올라갔거나 취소되었을 수 있습니다.');
  await arm(c, at);
  return { item: await publicItem(env, Object.assign({}, r, { at, data, state: 'wait', error: '' })), counts: await schedCounts(env, me.id) };
}

/** 예약 취소(붙여 둔 사진도 정리) */
export async function apiCancelScheduled(c, token, id) {
  const env = c.env;
  const { me, r } = await mine(c, token, id);
  const d = await readData(env, r);
  const res = await q(env, "DELETE FROM scheduled WHERE id = ? AND user_id = ? AND state IN ('wait', 'fail') RETURNING id", r.id, me.id).all();
  if (!(res.results || []).length) throw new Error('예약 글을 찾을 수 없습니다. 이미 올라갔거나 취소되었을 수 있습니다.');
  const keys = await trackedKeys(env, Array.isArray(d.media) ? d.media : []);
  if (keys.length) {
    await q(env, `UPDATE media_files SET post_id = 0 WHERE key IN (${keys.map(() => '?').join(',')}) AND post_id = ?`, ...keys, -Number(r.id)).run();
    await dropMedia(env, keys, c.ctx && c.ctx.waitUntil ? p => c.ctx.waitUntil(p) : undefined);
  }
  return { id: Number(r.id), counts: await schedCounts(env, me.id) };
}

/** 지금 올리기. asNew: 답글 대상이 지워졌을 때 새 타래로 */
export async function apiPublishScheduled(c, token, id, asNew) {
  const env = c.env;
  const { me, r } = await mine(c, token, id);
  const claim = await q(env, "UPDATE scheduled SET state = 'busy', updated_at = ? WHERE id = ? AND state IN ('wait', 'fail') RETURNING id", Date.now(), r.id).all();
  if (!(claim.results || []).length) throw new Error('예약 글을 찾을 수 없습니다. 이미 올라갔거나 취소되었을 수 있습니다.');
  const d = await readData(env, r);
  try {
    const post = await createPost(c, { token, mediaFrom: -Number(r.id) }, d.content, asNew ? 0 : Number(r.reply_to), Number(r.au), d.cw, d.media, d.npc, d.event || null);
    await q(env, 'DELETE FROM scheduled WHERE id = ?', r.id).run();
    return { post, counts: await schedCounts(env, me.id) };
  } catch (e) {
    await q(env, "UPDATE scheduled SET state = 'fail', error = ?, updated_at = ? WHERE id = ?", publicError('apiPublishScheduled', e), Date.now(), r.id).run();
    throw e;
  }
}

// ───── 플러그인이 맡기는 글(ctx.send): 받는 멤버만 보는 글을 지금 또는 정한 시각에 ─────
const PLUG_DATA_MAX = 8 * 1024;
/**
 * form: { to(받는 멤버. 둘만 보는 타래의 답글이면 없어도 됨), content, replyTo, au, npc, at(0이면 지금), data(글에 딸려 post.ext.<플러그인>으로 가는 자료), memo(쓴 사람의 목록에만), notice(앱 알림 문구), page(못 올렸을 때 열 화면) }
 * 정한 시각 전에는 받는 멤버에게 아무것도 보내지 않습니다. 돌려주는 것: { post } 또는 { id }
 */
export async function pluginSend(c, pid, form) {
  const env = c.env;
  form = form || {};
  if (!c.me) throw new Error('로그인한 멤버만 보낼 수 있습니다.');
  await assertOpen(env);
  const uid = Number(c.me.id);
  let to = Number(form.to) || 0;
  const replyTo = Number(form.replyTo) || 0;
  const content = cleanText(form.content, c.conf.maxPost, '글');
  if (!content.trim()) throw new Error('내용을 입력해 주세요.');
  const data = form.data === undefined ? null : form.data;
  const memo = form.memo === undefined ? null : form.memo;
  if (JSON.stringify([data, memo]).length > PLUG_DATA_MAX) throw new Error('글에 딸린 플러그인 자료가 너무 큽니다.');
  const notice = String(form.notice || '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 100);
  const page = /^[a-z0-9][a-z0-9-]{0,29}$/.test(String(form.page || '')) ? String(form.page) : '';
  const npc = cleanNpcPick(form.npc);
  let au = Number(form.au) || 0;
  if (replyTo) {
    const r = await first(env, 'SELECT * FROM posts WHERE id = ?', replyTo);
    if (!r || Number(r.deleted) || hiddenFor(r, uid)) throw new Error('답글을 달 글이 없거나 삭제되었습니다.');
    // 둘만 보는 타래에 답하면 받는 멤버는 늘 그 상대(NPC로 쓴 글이면 누구인지 화면은 모름)
    if (r.priv_to) to = String(r.priv_to).split(',').filter(Boolean).map(Number).find(x => x !== uid) || 0;
    else if (!to) to = Number(r.user_id);
    au = Number(r.au) || 0;
  } else if (au && !(await first(env, 'SELECT id FROM aus WHERE id = ? AND deleted = 0', au))) throw new Error('존재하지 않는 구분입니다.');
  if (to === uid || !(c.users || []).some(u => Number(u.id) === to)) throw new Error('받는 멤버를 선택해 주세요.');
  if (npc && npc.id) {
    const n = await first(env, 'SELECT au, deleted FROM npcs WHERE id = ?', npc.id);
    if (!n || Number(n.deleted)) throw new Error('고른 NPC가 없거나 삭제되었습니다. 다른 NPC를 골라 주세요.');
    if (Number(n.au) && Number(n.au) !== au) throw new Error('고른 NPC는 이 구분에서 쓸 수 없습니다.');
  }
  if (!Number(form.at)) return { post: await createPost(c, { uid, to, plug: { id: pid, data }, notice }, content, replyTo, au, '', [], npc, null) };
  const at = cleanAt(form.at, env);
  const cnt = await first(env, "SELECT COUNT(*) AS n FROM scheduled WHERE user_id = ? AND kind = ? AND state != 'done'", uid, pid);
  if (Number(cnt.n) >= SCHED_MAX) throw new Error(`아직 도착하지 않은 것은 ${SCHED_MAX}개까지 둘 수 있습니다.`);
  await q(env, "INSERT OR IGNORE INTO counters (k, n) VALUES ('sched_seq', (SELECT IFNULL(MAX(id), 0) FROM scheduled))").run();
  const id = await nextSeq(env, 'sched_seq');
  const now = Date.now();
  const enced = await enc(env, JSON.stringify({ content, cw: '', media: [], npc, event: null, to, data, memo, notice, page }), 'sched:' + id);
  await q(env, "INSERT INTO scheduled (id, user_id, at, reply_to, au, data, created_at, updated_at, state, kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'wait', ?)", id, uid, at, replyTo, au, enced, now, now, pid).run();
  await arm(c, at);
  return { id };
}
/** 부른 사람이 이 플러그인으로 맡긴, 아직 올라가지 않은 글. at은 플러그인이 화면에 보낼지 정합니다 */
export async function pluginSent(c, pid) {
  if (!c.me) return [];
  const rows = await all(c.env, "SELECT * FROM scheduled WHERE user_id = ? AND kind = ? AND state != 'done' ORDER BY created_at DESC, id DESC", c.me.id, pid);
  if (rows.some(r => r.state === 'wait' && Number(r.at) < Date.now() - 60000)) await arm(c, Date.now());
  return Promise.all(rows.map(async r => {
    const d = await readData(c.env, r);
    return { id: Number(r.id), at: Number(r.at), createdAt: Number(r.created_at) || 0, state: String(r.state), error: String(r.error || ''),
      au: Number(r.au) || 0, replyTo: Number(r.reply_to) || 0, to: Number(d.to) || 0, content: String(d.content || ''), npc: d.npc || null, data: d.data, memo: d.memo };
  }));
}
/** 맡긴 글 취소(올라가기 전에만). 취소했으면 true */
export async function pluginUnsend(c, pid, id) {
  if (!c.me) return false;
  await assertOpen(c.env);
  const res = await q(c.env, "DELETE FROM scheduled WHERE id = ? AND user_id = ? AND kind = ? AND state IN ('wait', 'fail') RETURNING id", Number(id) || 0, c.me.id, pid).all();
  return !!(res.results || []).length;
}

/** 알람: 때가 된 예약 글을 올립니다. 돌려주는 것: 다음 알람 시각(없으면 0) */
export async function runDue(env, ctx, url) {
  let rows;
  try { rows = await all(env, "SELECT * FROM scheduled WHERE state = 'wait' AND at <= ? ORDER BY at, id LIMIT ?", Date.now(), PER_RUN + 1); } catch (e) {
    if (!/no such table/i.test(String(e && e.message))) throw e;
    await ensureSchema(env);
    return 0;
  }
  try { await assertOpen(env); } catch (e) { return Date.now() + 15 * 60 * 1000; } // 사이트가 잠겨 있으면 15분 뒤에 다시
  for (const r of rows.slice(0, PER_RUN)) await publishDue(env, ctx, url, r);
  if (rows.length > PER_RUN) return Date.now() + 1000;
  const nx = await first(env, "SELECT MIN(at) AS at FROM scheduled WHERE state = 'wait'");
  return nx && nx.at ? Math.max(Number(nx.at), Date.now() + 1000) : 0;
}
async function publishDue(env, ctx, url, r) {
  const claim = await q(env, "UPDATE scheduled SET state = 'busy', updated_at = ? WHERE id = ? AND state = 'wait' RETURNING id", Date.now(), r.id).all();
  if (!(claim.results || []).length) return;
  const c = makeCtx({ url: url || 'https://localhost/' }, env, ctx);
  const d = await readData(env, r);
  const kind = String(r.kind || '');
  const who = { uid: Number(r.user_id), mediaFrom: -Number(r.id) };
  if (kind) {
    Object.assign(who, { to: d.to, plug: { id: kind, data: d.data }, notice: d.notice });
    // 플러그인이 맡긴 글은 그사이 답글 달 글이 지워졌어도 새 타래로 올립니다
    if (r.reply_to) { const pr = await first(env, 'SELECT deleted FROM posts WHERE id = ?', Number(r.reply_to)); if (!pr || Number(pr.deleted)) r.reply_to = 0; }
  }
  try {
    await createPost(c, who, d.content, Number(r.reply_to), Number(r.au), d.cw, d.media, d.npc, d.event || null);
    await q(env, 'DELETE FROM scheduled WHERE id = ?', r.id).run();
  } catch (e) {
    const why = publicError('scheduled', e);
    const rev = await batch(env, [q(env, BUMP_REV), q(env, "UPDATE scheduled SET state = 'fail', error = ?, updated_at = ? WHERE id = ?", why, Date.now(), r.id)]);
    c.changed(Number(rev[0][0].n)); // 화면의 '예약 글' 수를 고치도록
    try { await notifyFromPlugin(c, 'sched', Number(r.user_id), '예약한 글을 올리지 못했습니다. ' + why, kind ? (d.page ? '#/x/' + kind + '/' + d.page : '') : '#/scheduled'); } catch (e2) { console.error('예약 알림', e2); }
  } finally {
    if (c.rev) await afterWrite(c);
  }
}
