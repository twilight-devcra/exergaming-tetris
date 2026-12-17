// 휴대폰을 페달 대신 쓴다: 게임 PC 와 휴대폰(phone.html)이 중계(relay/relay.js)의 숨은 방 하나로 이야기한다.
// PC 가 'phone-pedal' 방을 만들어 번호 네 자리를 보이고, 휴대폰이 그 번호로 들어와 RPM 을 PHONE_SEND_MS 마다 보낸다.
// 중계는 바꾸지 않았다: 방 정보(info)를 보내지 않으니 방 목록에는 보이지 않는다.
// 휴대폰은 RPM 을 스스로 셈하고 그 결과만 보낸다 (센서 값은 휴대폰 밖으로 나가지 않는다). 메시지 (data):
//   휴대폰 → PC  { p: 'pedal', rpm, revs, amp, thr, cal, fast } amp = 흔들림 크기, thr = 가만히 있음 문턱, cal = 보정한 한 바퀴의 흔들림 수 (0 = 보정 안 함),
//                fast = 빠르게 재기에서 잰 RPM (0 = 안 함). rpm 은 휴대폰이 읽은 그대로: 게임이 fast 로 줄인다
//                { p: 'calibration', …calibrateMotion 의 요약 } 또는 { p: 'calibration', error } 또는 { p: 'calibration', cleared: true }
//   PC → 휴대폰  { p: 'calibrate', op: 'start', beatMs, ms }  지금부터 ms 동안 기록해 보정한다 (박자와 안내는 PC 화면이 한다)
//                { p: 'calibrate', op: 'fast', rpm }  빠르게 재기 결과를 휴대폰에 저장 → { p: 'calibration', fast }
//                { p: 'calibrate', op: 'cancel' | 'clear' }  (clear 는 빠르게 재기도 지운다)
//                { p: 'reload' }  휴대폰 페이지를 새로 고친다 (v 가 다를 때)
// 중계는 게임과 같다 (relayUrlFor): GitHub Pages 면 공용 중계, node server.js 면 그 서버 (같은 와이파이의 휴대폰은 http://PC주소:포트 로 연다).
// 아이폰은 HTTPS 페이지에서만 움직임 센서를 쓸 수 있어 GitHub Pages 로 연다. 안드로이드 크롬은 http 로도 된다.
import { relayUrlFor } from '../raid/session.js';

export const PHONE_KIND = 'phone-pedal';
export const PHONE_SEND_MS = 250;
// 휴대폰 페이지와 게임이 같은 약속을 쓰는지: 메시지를 바꾸면 올린다. 휴대폰은 'pedal' 메시지마다 v 로 보낸다.
// 휴대폰 탭이 열린 채로 남아 있으면 예전 코드가 그대로 돈다: 게임은 v 가 다르면 새로 고치라고 보이고, { p: 'reload' } 를 보낸다
export const PHONE_PROTOCOL = 3;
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
  // onPhone(data): 'pedal' 을 뺀 휴대폰 메시지 (보정 결과). this.phone = 마지막 'pedal' 메시지
  constructor({ url = phoneRelayUrl(), onRpm = () => {}, onState = () => {}, onPhone = () => {} } = {}) {
    super(url);
    this.onRpm = onRpm;
    this.onState = onState;
    this.onPhone = onPhone;
    this.state = 'off';
    this.phone = null;
  }

  toPhone(data) {
    this.send({ t: 'send', to: '*', data });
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
      this.phone = data.data;
      this.onRpm(Number(data.data.rpm));
    } else if (data.t === 'msg' && data.data && typeof data.data === 'object') {
      this.onPhone(data.data);
    }
  }

  members(list) {
    const phone = (list || []).some((member) => member.id !== this.member && member.connected);
    if (!phone) this.phone = null;
    this.set(phone ? 'paired' : 'waiting');
  }
}

// 휴대폰 쪽. onState(state, detail): 'connecting' | 'joined' | 'no-room' | 'lost' | 'off'
export class PhonePedalClient extends RelayPeer {
  // onMessage(data): PC 가 보낸 메시지 ('calibrate')
  constructor({ url = phoneRelayUrl(), onState = () => {}, onMessage = () => {} } = {}) {
    super(url);
    this.onState = onState;
    this.onMessage = onMessage;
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
    } else if (data.t === 'msg' && data.data && typeof data.data === 'object') {
      this.onMessage(data.data);
    }
  }

  toPc(data) {
    this.send({ t: 'send', to: '*', data });
  }

  // extra: { amp, thr, cal }
  sendRpm(rpm, revolutions, extra = {}) {
    this.toPc({ p: 'pedal', v: PHONE_PROTOCOL, rpm: Math.round(rpm * 10) / 10, revs: revolutions, ...extra });
  }
}
