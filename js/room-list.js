// 방 고르기 화면의 열린 방 목록: 중계(relay/relay.js)에 따로 붙어 2초마다 묻는다. 방에 들어가지는 않는다.
// 방장 태블릿이 알린 방 중 판 중이 아닌 방만 온다 ({ code, kind, name, players, detail }). kind 를 주지 않으면 모든 모드.
// lookup(code): 방 번호로 들어가기 전에 그 방의 모드를 묻는다 (판 중인 방도). 없으면 null.
// 중계가 붙자마자 보내는 서버 난이도 값(tuning)도 여기서 받아 둔다 (js/tuning.js).
import { receiveServerTuning } from './tuning.js';

const LIST_SECONDS = 2;
const RETRY_SECONDS = 4;
const LOOKUP_SECONDS = 4;

export class RoomList {
  constructor(url, kind = null) {
    this.url = url;
    this.kind = kind;     // 'raid' | 'tower' | null (모두)
    this.lookups = new Map(); // 방 번호 → 답을 기다리는 resolve 들
    this.rooms = [];
    this.ready = false;   // 중계에게서 목록을 한 번이라도 받았나
    this.socket = null;
    this.timer = null;
    this.retry = null;
    this.stopped = false;
  }

  start() {
    if (this.url) this.connect();
    return this;
  }

  connect() {
    let socket;
    try {
      socket = new WebSocket(this.url);
    } catch {
      this.later();
      return;
    }
    this.socket = socket;
    socket.onopen = () => {
      this.ask();
      for (const code of this.lookups.keys()) socket.send(JSON.stringify({ t: 'lookup', room: code })); // 연결 전에 물은 것
      this.timer = setInterval(() => this.ask(), LIST_SECONDS * 1000);
    };
    socket.onmessage = (event) => {
      let data;
      try { data = JSON.parse(event.data); } catch { return; }
      if (data.t === 'rooms' && Array.isArray(data.rooms)) {
        this.rooms = data.rooms;
        this.ready = true;
      } else if (data.t === 'tuning') {
        receiveServerTuning(data.values); // 서버 난이도 값 (혼자 연습도 쓴다)
      } else if (data.t === 'lookup') {
        this.answer(String(data.room), data.kind ?? null);
      }
    };
    socket.onclose = () => {
      clearInterval(this.timer);
      if (this.socket === socket && !this.stopped) this.later();
    };
  }

  later() {
    clearTimeout(this.retry);
    this.retry = setTimeout(() => !this.stopped && this.connect(), RETRY_SECONDS * 1000);
  }

  ask() {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify({ t: 'list', kind: this.kind }));
  }

  lookup(code) {
    code = String(code);
    return new Promise((resolve) => {
      const waiting = this.lookups.get(code) || [];
      waiting.push(resolve);
      this.lookups.set(code, waiting);
      setTimeout(() => this.answer(code, null, resolve), LOOKUP_SECONDS * 1000);
      if (this.socket?.readyState === 1) this.socket.send(JSON.stringify({ t: 'lookup', room: code })); // 아니면 연결되면 보낸다
    });
  }

  // only: 이 기다림 하나만 (시간이 다 됐다). 없으면 그 번호를 기다리는 모두
  answer(code, kind, only = null) {
    const waiting = this.lookups.get(code) || [];
    const done = only ? waiting.filter((resolve) => resolve === only) : waiting;
    for (const resolve of done) resolve(kind);
    const rest = waiting.filter((resolve) => !done.includes(resolve));
    if (rest.length) this.lookups.set(code, rest);
    else this.lookups.delete(code);
  }

  stop() {
    for (const code of [...this.lookups.keys()]) this.answer(code, null);
    this.stopped = true;
    clearInterval(this.timer);
    clearTimeout(this.retry);
    if (this.socket) {
      this.socket.onclose = null;
      this.socket.close();
    }
    this.socket = null;
  }
}
