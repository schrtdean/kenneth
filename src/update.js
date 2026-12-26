// 리치 본체의 새 버전 확인: 원본 저장소(UPSTREAM 파일)의 src/version.js와 이 사이트의 버전을 비교합니다.
// 커밋이 아니라 버전 번호로 비교하므로, 원본의 커밋 기록이 바뀌거나 사용자 저장소의 커밋이 원본과 달라도 됩니다.
import { getMeta, setMetaStmt } from './db.js';
import { fetchText, newerVersion } from './plugins.js';
import { UPSTREAM } from './plugins.gen.js';
import { VERSION } from './version.js';

const KEY = 'upstream_version';
const OK_MS = 6 * 3600e3; // 받은 버전을 다시 쓰는 시간
const FAIL_MS = 30 * 60e3; // 받지 못했을 때 다시 시도하기까지

/** 원본 저장소 주소에서 버전 파일과 업데이트 설명의 주소. GitHub·GitLab이 아니면 null */
export function upstreamUrls(src) {
  const u = String(src || '').trim().replace(/\/+$/, '').replace(/\.git$/, '');
  const m = /^https:\/\/(github|gitlab)\.com\/[^\s/"'<>?#]+\/[^\s"'<>?#]+$/.exec(u);
  if (!m) return null;
  return { file: u + (m[1] === 'github' ? '' : '/-') + '/raw/main/src/version.js', how: u + '#' + encodeURIComponent('61-업데이트-받기') };
}
/** src/version.js의 글에서 버전 번호. 없으면 '' */
export function parseVersion(text) {
  const m = /^export const VERSION = '(\d+(?:\.\d+){0,5})';/m.exec(String(text || ''));
  return m && m[1].length <= 30 ? m[1] : '';
}

async function latestVersion(env, file) {
  let had = null;
  try { had = JSON.parse(await getMeta(env, KEY) || 'null'); } catch (e) { if (!(e instanceof SyntaxError)) throw e; }
  if (had && had.file !== file) had = null; // 원본 주소가 바뀜
  const now = Date.now();
  if (had && now < had.next) return had.v;
  let v = '';
  try { v = parseVersion(await fetchText(env, file, 4096, '버전 정보')); } catch (e) { console.error('version check', e && e.message); }
  const next = now + (v ? OK_MS : FAIL_MS);
  if (!v && had) v = had.v; // 이번에 받지 못하면 전에 받은 값
  await setMetaStmt(env, KEY, JSON.stringify({ file, v, next })).run();
  return v;
}

/** 돌려주는 것: { current, latest(확인하지 못했으면 ''), newer, how(업데이트 설명 주소) } */
export async function apiVersion(c, token) {
  await c.auth(token);
  const urls = upstreamUrls(UPSTREAM);
  // 시험용(.dev.vars의 DEV_ALLOW_LOCAL=1): 흉내 서버의 버전 파일
  const file = (c.env.DEV_ALLOW_LOCAL && c.env.DEV_VERSION_URL) || (urls && urls.file);
  const latest = file ? await latestVersion(c.env, String(file)) : '';
  return { current: VERSION, latest, newer: !!latest && newerVersion(latest, VERSION), how: urls ? urls.how : '' };
}
