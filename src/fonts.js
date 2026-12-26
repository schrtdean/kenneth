// 사이트에 추가하는 글꼴: 추가·제거는 누르는 즉시 저장합니다(사이트 관리의 [저장]과 따로).
// 불러올 수 있는 글꼴인지는 화면이 먼저 불러와 보고, 되는 것만 여기로 보냅니다.
// 업로드한 파일은 font_files 표에 조각(Base64)으로 나눠 두고 GET /font/<이름> 으로 줍니다. 테마에는 'font:<이름>'으로 적습니다.
// 로그인 화면에도 쓰이므로 주소를 아는 사람은 받을 수 있습니다(로고와 같음).
import { q, all, first, getMeta, takeRate } from './db.js';
import { b64dec, hex, randomBytes } from './crypto.js';
import { readTheme, sanitizeTheme, storeTheme, parseTheme, FONT_MAX, FONT_REF_RE } from './theme.js';

const FILE_MAX = 8 * 1024 * 1024;
const PART = 600 * 1024;               // 조각 하나(원본 바이트). D1의 한 칸 한도(2MB)보다 작게
const PARTS = Math.ceil(FILE_MAX / PART);
const KEY_RE = /^[0-9a-f]{24}$/;

function fontType(b) {
  const m = String.fromCharCode(b[0], b[1], b[2], b[3]);
  if (m === 'wOF2') return 'font/woff2';
  if (m === 'wOFF') return 'font/woff';
  if (m === 'OTTO') return 'font/otf';
  if (m === '\u0000\u0001\u0000\u0000' || m === 'true') return 'font/ttf';
  return '';
}
const decode = s => (typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(s) : b64dec(s));

/** 글꼴 파일 조각 올리기. 첫 조각(part 0)은 key 없이 보내고, 받은 key로 나머지를 차례로 보냅니다 → { key } */
export async function apiFontPut(c, token, key, part, data) {
  const me = await c.auth(token);
  await takeRate(c.env, 'font_' + me.id, 30 * PARTS, 3600);
  part = Number(part);
  data = String(data || '');
  if (!Number.isInteger(part) || part < 0 || part >= PARTS || data.length > Math.ceil(PART / 3) * 4) throw new Error('글꼴 파일은 8MB까지 업로드할 수 있습니다.');
  if (!data || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw new Error('글꼴 파일을 읽지 못했습니다.');
  if (part === 0) {
    if (!fontType(b64dec(data.slice(0, 8)))) throw new Error('woff2, woff, ttf, otf 파일만 업로드할 수 있습니다.');
    key = hex(randomBytes(12));
  } else {
    key = String(key || '');
    // 이미 글꼴로 추가한 파일에는 덧붙일 수 없음
    const prev = KEY_RE.test(key) && !(await readTheme(c.env)).fonts.some(f => fileKeys([f]).includes(key))
      && await first(c.env, 'SELECT MAX(part) AS n FROM font_files WHERE key = ?', key);
    if (!prev || prev.n !== part - 1) throw new Error('글꼴 파일을 업로드하지 못했습니다. 다시 시도하세요.');
  }
  await q(c.env, 'INSERT INTO font_files (key, part, data, created_at) VALUES (?, ?, ?, ?)', key, part, data, Date.now()).run();
  return { key };
}

/** 글꼴 목록에 적힌 업로드 파일 이름들 */
function fileKeys(fonts) {
  return (fonts || []).flatMap(f => (f.files || []).map(x => (String(x.url).match(FONT_REF_RE) || [])[1])).filter(Boolean);
}
/** 저장할 글꼴 목록에 없는 파일을 지우는 문장. gone: 방금 뺀 글꼴의 파일(바로 지움), 나머지는 올리는 중일 수 있어 한 시간 지난 것만 */
export function fontCleanupStmt(env, fonts, gone) {
  const keep = fileKeys(fonts), now = fileKeys(gone).filter(k => !keep.includes(k));
  const marks = n => Array(n).fill('?').join(',');
  return q(env, `DELETE FROM font_files WHERE key NOT IN (${marks(keep.length)}) AND (created_at < ? OR key IN (${marks(now.length)}))`, ...keep, Date.now() - 3600e3, ...now);
}

async function saveFonts(c, change) {
  const raw = await getMeta(c.env, 'theme');
  const cur = parseTheme(raw);
  const next = sanitizeTheme(Object.assign({}, cur, { fonts: change(cur.fonts) }));
  next.icons = cur.icons;
  const gone = cur.fonts.filter(f => !next.fonts.some(n => n.id === f.id));
  return storeTheme(c, next, [fontCleanupStmt(c.env, next.fonts, gone)]);
}

export async function apiFontAdd(c, token, font) {
  await c.auth(token);
  const keys = fileKeys([font || {}]);
  for (const k of keys) if (!(await first(c.env, 'SELECT 1 AS x FROM font_files WHERE key = ? AND part = 0', k))) throw new Error('업로드한 글꼴 파일을 찾지 못했습니다. 다시 업로드해 주세요.');
  return saveFonts(c, fonts => {
    if (fonts.length >= FONT_MAX) throw new Error('글꼴은 ' + FONT_MAX + '개까지 추가할 수 있습니다.');
    if (fonts.some(f => f.family.toLowerCase() === String((font && font.family) || '').trim().toLowerCase())) throw new Error('이미 추가한 글꼴입니다.');
    const one = sanitizeTheme({ fonts: [font] }).fonts;
    if (!one.length) throw new Error('글꼴 주소를 확인해 주세요.');
    return fonts.concat(one);
  });
}

export async function apiFontRemove(c, token, id) {
  await c.auth(token);
  return saveFonts(c, fonts => fonts.filter(f => f.id !== String(id)));
}

/** GET /font/<이름> : 업로드한 글꼴 파일 */
export async function fontGet(req, env, key) {
  const part = async n => { const r = (await all(env, 'SELECT data FROM font_files WHERE key = ? AND part = ?', key, n))[0]; return r ? decode(r.data) : null; };
  let head = null;
  try { head = KEY_RE.test(key) ? await part(0) : null; } catch (e) { console.error('font get', e); }
  if (!head) return new Response('not found', { status: 404 });
  let n = 0;
  const body = new ReadableStream({
    async pull(ctl) {
      const b = n === 0 ? head : await part(n);
      n++;
      if (!b) { ctl.close(); return; }
      ctl.enqueue(b);
      if (b.length < PART) ctl.close();
    },
  });
  return new Response(req.method === 'HEAD' ? null : body, {
    headers: {
      'Content-Type': fontType(head) || 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*', // 화면이 다른 주소(Pages)이거나 내보낸 웹 페이지일 때도
      'Cross-Origin-Resource-Policy': 'cross-origin',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'",
    },
  });
}
