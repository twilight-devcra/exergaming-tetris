// 휴대폰을 페달 대신 쓴다: 게임 PC 와 휴대폰(phone.html)이 중계(relay/relay.js)의 숨은 방 하나로 이야기한다.
// PC 가 'phone-pedal' 방을 만들어 번호 네 자리를 보이고, 휴대폰이 그 번호로 들어와 RPM 을 PHONE_SEND_MS 마다 보낸다.
// 중계는 바꾸지 않았다: 방 정보(info)를 보내지 않으니 방 목록에는 보이지 않는다.
// 중계는 게임과 같다 (relayUrlFor): GitHub Pages 면 공용 중계, node server.js 면 그 서버 (같은 와이파이의 휴대폰은 http://PC주소:포트 로 연다).
// 아이폰은 HTTPS 페이지에서만 움직임 센서를 쓸 수 있어 GitHub Pages 로 연다. 안드로이드 크롬은 http 로도 된다.
import { relayUrlFor } from '../raid/session.js';

export const PHONE_KIND = 'phone-pedal';
export const PHONE_SEND_MS = 250;
const RETRY_MS = 2000;

export function phoneRelayUrl() {
  return relayUrlFor('');
}

const newMemberId = (prefix) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

class RelayPeer {
  constructor(url) {
    this.url = url;
    this.socket = null;
    this.wanted = false;
    this.retry = null;
    this.room = null;
    this.member = null;
  }

  open() {
    clearTimeout(this.retry);
    let socket;
    try { socket = new WebSocket(this.url); } catch { return this.later(); }
    this.socket = socket;
    socket.onopen = () => this.opened();
    socket.onmessage = (event) => {
      let data;
      try { data = JSON.parse(event.data); } catch { return; }
      this.received(data);
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.closed();
      if (this.wanted) this.later();
    };
  }

  later() { this.retry = setTimeout(() => { if (this.wanted) this.open(); }, RETRY_MS); }

  send(message) {
    if (this.socket?.readyState === 1) this.socket.send(JSON.stringify(message));
  }

  stop() {
    this.wanted = false;
    clearTimeout(this.retry);
    this.send({ t: 'leave' });
    const socket = this.socket;
    this.socket = null;
    socket?.close();
  }
}

// 게임 PC 쪽. onState(state, detail): 'off' | 'connecting' | 'waiting' (detail = 번호) | 'paired' (detail = 번호) | 'lost'
export class PhonePedalHost extends RelayPeer {
  constructor({ url = phoneRelayUrl(), onRpm = () => {}, onState = () => {} } = {}) {
    super(url);
    this.onRpm = onRpm;
    this.onState = onState;
    this.state = 'off';
  }

  start() {
    if (this.wanted) return;
    this.wanted = true;
    this.member = newMemberId('pc');
    this.room = null;
    this.set('connecting');
    this.open();
  }

  stop() {
    super.stop();
    this.room = null;
    this.set('off');
  }

  set(state, detail = this.room) {
    this.state = state;
    this.onState(state, detail);
  }

  opened() {
    // 끊겼다 다시 붙으면 같은 방으로 (휴대폰은 그대로 있다)
    if (this.room) this.send({ t: 'join', room: this.room, member: this.member, kind: PHONE_KIND });
    else this.send({ t: 'create', member: this.member, kind: PHONE_KIND });
  }

  closed() {
    if (this.wanted) this.set('lost');
  }

  received(data) {
    if (data.t === 'welcome') {
      this.room = data.room;
      this.members(data.members);
    } else if (data.t === 'members') {
      this.members(data.members);
    } else if (data.t === 'error' && data.reason === 'no-room') {
      this.room = null; // 방이 사라졌다 (오래 비어 있었다): 새 번호
      this.send({ t: 'create', member: this.member, kind: PHONE_KIND });
    } else if (data.t === 'msg' && data.data?.p === 'pedal') {
      this.onRpm(Number(data.data.rpm));
    }
  }

  members(list) {
    const phone = (list || []).some((member) => member.id !== this.member && member.connected);
    this.set(phone ? 'paired' : 'waiting');
  }
}

// 휴대폰 쪽. onState(state, detail): 'connecting' | 'joined' | 'no-room' | 'lost' | 'off'
export class PhonePedalClient extends RelayPeer {
  constructor({ url = phoneRelayUrl(), onState = () => {} } = {}) {
    super(url);
    this.onState = onState;
    this.pcHere = false;
  }

  join(room) {
    this.stop();
    this.wanted = true;
    this.room = String(room);
    this.member = newMemberId('phone');
    this.onState('connecting');
    this.open();
  }

  stop() {
    super.stop();
    this.onState('off');
  }

  opened() {
    this.send({ t: 'join', room: this.room, member: this.member, kind: PHONE_KIND });
  }

  closed() {
    if (this.wanted) this.onState('lost');
  }

  received(data) {
    if (data.t === 'welcome' || data.t === 'members') {
      this.pcHere = (data.members || []).some((member) => member.id !== this.member && member.connected);
      this.onState('joined', this.pcHere);
    } else if (data.t === 'error' && data.reason === 'no-room') {
      this.wanted = false;
      this.socket?.close();
      this.onState('no-room');
    }
  }

  sendRpm(rpm, revolutions) {
    this.send({ t: 'send', to: '*', data: { p: 'pedal', rpm: Math.round(rpm * 10) / 10, revs: revolutions } });
  }
}
