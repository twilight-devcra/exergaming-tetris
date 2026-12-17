// 판 기록을 중계(relay/relay.js)에 모은다: 밸런스 조정용. 관리 화면(admin.html)의 '플레이 기록'에서 본다.
// 이름·반·번호는 보내지 않는다 (학년만). 초마다 페달 기록·레이스 거리 기록도 보내지 않는다.
// 기록은 이 기기의 대기열(localStorage)에 먼저 넣고, 중계에 따로 잠깐 붙어 보낸다. 중계가 받았다고 답한 것만 지운다
// (연결이 없거나 옛 중계면 다음 판이 끝날 때·앱을 열 때 다시 보낸다).
//   kind 'game'    판 하나 (모드마다의 판 요약)
//   kind 'rating'  판 뒤에 고른 재미 점수 (ref = 판 id). 같은 판에 여러 번이면 마지막 것
//   kind 'balance' 밸런스 측정 (관리자가 한 판. 위험 요소 측정이면 위험마다의 결과)
import { relayUrlFor } from './raid/session.js';

const QUEUE_KEY = 'pedalblocks.sessionQueue';
const DEVICE_KEY = 'pedalblocks.deviceId';
const QUEUE_MAX = 300;
const BATCH_BYTES = 40 * 1024;  // 중계는 64KB 넘는 메시지를 끊는다
const GIVE_UP_MS = 15000;
const PRIVATE = ['classNo', 'studentNo', 'rpmTrace', 'distanceTrace'];

const storage = () => (typeof window === 'undefined' ? null : window.localStorage);

function load() {
  try { return JSON.parse(storage()?.getItem(QUEUE_KEY) || '[]'); } catch { return []; }
}

function store(queue) {
  try { storage()?.setItem(QUEUE_KEY, JSON.stringify(queue.slice(-QUEUE_MAX))); } catch { /* 꽉 찼으면 이번 것은 못 남긴다 */ }
}

// 기기 id: 기록끼리 같은 기기인지만 알 수 있다 (여러 학생이 같은 태블릿을 쓴다)
function deviceId() {
  let id = storage()?.getItem(DEVICE_KEY);
  if (!id) {
    id = `d-${Math.random().toString(36).slice(2, 10)}`;
    try { storage()?.setItem(DEVICE_KEY, id); } catch { /* 이번만 */ }
  }
  return id;
}

export function queueSession(record) {
  const clean = { ...record };
  for (const key of PRIVATE) delete clean[key];
  store([...load(), { v: 1, device: deviceId(), ...clean }]);
}

export const queueGame = (record) => queueSession({ kind: 'game', ...record });
export const queueRating = (gameId, rating) => queueSession({ kind: 'rating', id: `${gameId}-r${Date.now().toString(36)}`, ref: gameId, at: Date.now(), rating });
export const queueBalance = (record) => queueSession({ kind: 'balance', id: `b-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, at: Date.now(), ...record });

let flushing = false;

// 대기열을 중계에 보낸다 (이미 보내는 중이면 그대로)
export function flushSessions(relaySetting) {
  const url = relayUrlFor(relaySetting);
  if (flushing || !url || !load().length || typeof WebSocket === 'undefined') return;
  let socket;
  try { socket = new WebSocket(url); } catch { return; }
  flushing = true;
  let waiting = 0;
  const done = () => { try { socket.close(); } catch { /* 이미 닫힘 */ } };
  const giveUp = setTimeout(done, GIVE_UP_MS);
  socket.onopen = () => {
    let batch = [];
    let bytes = 0;
    const send = () => {
      if (!batch.length) return;
      socket.send(JSON.stringify({ t: 'log', records: batch }));
      waiting++;
      batch = [];
      bytes = 0;
    };
    for (const record of load()) {
      const size = JSON.stringify(record).length;
      if (bytes + size > BATCH_BYTES) send();
      batch.push(record);
      bytes += size;
    }
    send();
  };
  socket.onmessage = (event) => {
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    if (data.t !== 'logged' || !Array.isArray(data.ids)) return;
    const sent = new Set(data.ids);
    store(load().filter((record) => !sent.has(record.id)));
    if (--waiting <= 0) done();
  };
  socket.onclose = () => {
    clearTimeout(giveUp);
    flushing = false;
  };
}
