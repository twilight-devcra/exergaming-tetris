// 방 고르기 화면의 열린 방 목록: 중계(relay/relay.js)에 따로 붙어 2초마다 묻는다. 방에 들어가지는 않는다.
// 방장 태블릿이 알린 방 중 판 중이 아닌 방만 온다 ({ code, name, players, detail }).
const LIST_SECONDS = 2;
const RETRY_SECONDS = 4;

export class RoomList {
  constructor(url, kind) {
    this.url = url;
    this.kind = kind;     // 'raid' | 'tower'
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
      this.timer = setInterval(() => this.ask(), LIST_SECONDS * 1000);
    };
    socket.onmessage = (event) => {
      let data;
      try { data = JSON.parse(event.data); } catch { return; }
      if (data.t === 'rooms' && Array.isArray(data.rooms)) {
        this.rooms = data.rooms;
        this.ready = true;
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

  stop() {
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
