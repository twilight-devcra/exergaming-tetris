// 서버 난이도 값: 관리 화면(admin.html)에서 정하면 중계(relay/relay.js)가 저장하고, 붙어 있는 모든 기기에 { t: 'tuning', values } 로 보낸다.
// values = { tower: { 'KEY' | 'KEY.i': 값 } } (모드마다 기본값과 다른 것만). 마지막으로 받은 것을 이 기기에 두어
// 연결 없이 하는 혼자 연습도 같은 값을 쓴다. 판 중에 바뀌어도 그 판은 그대로: 판을 시작할 때 값을 정한다.
// 모드마다 바꿀 수 있는 값의 목록(스키마)은 그 모드가 갖는다 (js/bridge/rules.js TOWER_TUNING).
// 스키마 한 줄: { key, index?, label, unit?, note?, min, max, step } 또는 묶음 제목 { group }. index = 배열 값의 몇 번째

const STORE_KEY = 'pedalblocks.serverTuning';

export const tuningId = (field) => (field.index === undefined ? field.key : `${field.key}.${field.index}`);
export const fieldDefault = (defaults, field) => (field.index === undefined ? defaults[field.key] : defaults[field.key][field.index]);

// 받은 값을 범위 안으로 (모르는 키는 버린다). 반환: 기본값과 다른 것만
export function cleanValues(schema, defaults, values) {
  const clean = {};
  for (const field of schema) {
    if (!field.key) continue;
    const id = tuningId(field);
    const value = Number(values?.[id]);
    if (values?.[id] === undefined || values?.[id] === null || values?.[id] === '' || !Number.isFinite(value)) continue;
    const bounded = Math.max(field.min, Math.min(field.max, value));
    if (bounded !== fieldDefault(defaults, field)) clean[id] = bounded;
  }
  return clean;
}

// target 을 기본값으로 되돌린 뒤 values 를 얹는다. 반환: 실제로 쓴 값 (cleanValues)
export function applyValues(target, schema, defaults, values) {
  Object.assign(target, structuredClone(defaults));
  const clean = cleanValues(schema, defaults, values);
  for (const [id, value] of Object.entries(clean)) {
    const [key, index] = id.split('.');
    if (index === undefined) target[key] = value;
    else target[key][Number(index)] = value;
  }
  return clean;
}

// ---------- 이 기기에 둔 서버 값 ----------
// Node(시험 도구)의 localStorage 는 건드리면 경고를 찍는다: 브라우저에서만
const storage = () => (typeof window === 'undefined' ? null : window.localStorage);
let current = load();

function load() {
  try {
    const parsed = JSON.parse(storage()?.getItem(STORE_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

// 마지막으로 받은 서버 값 (없으면 {}: 모두 기본값)
export const serverTuning = () => current;

// 중계가 보낸 값을 받아 둔다 (빈 값 = 관리 화면에서 모두 기본값으로 되돌렸다)
export function receiveServerTuning(values) {
  if (!values || typeof values !== 'object' || Array.isArray(values)) return;
  current = values;
  try { storage()?.setItem(STORE_KEY, JSON.stringify(values)); } catch { /* 저장 못 해도 이번에는 쓴다 */ }
}
