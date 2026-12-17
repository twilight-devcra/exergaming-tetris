// 페달 입력 하나로 합치기. exergaming-web-prototype 의 js/pedal.js 를 옮기고 시뮬레이션을 더했다.
// 입력원 (우선순위 순):
//  1. 센서 파형(lz) 케이던스 — js/pedal/cadence-est.js. 파형이 LZ_STALE_MS 넘게 끊기면 2로
//  2. 센서 avg_rpm (WORKOUT, 약 1초마다, 지연 약 4초)
//  3. 휴대폰 (phone.html, js/pedal/phone-link.js): 휴대폰이 잰 RPM. PHONE_STALE_MS 넘게 소식이 없으면 0
//  4. 자동 페달 (PC 테스트용): 정해 둔 RPM 을 그대로 낸다
//  5. 키보드: A / D 를 번갈아 누르면 한 번에 반 바퀴
const lerp = (start, end, amount) => start + (end - start) * amount;

export class Pedal {
  constructor() {
    this.lastKey = null;
    this.strokeTimes = [];
    this.smoothed = 0;
    this.sensorOn = false;
    this.sensorSeen = false;
    this.sensorRpm = 0;
    this.sensorAt = 0;
    this.zeroRun = 0;
    this.lzRpm = 0;
    this.lzAt = -Infinity;
    this.phoneOn = false;      // 휴대폰이 짝지어져 있다
    this.phoneRpm = 0;
    this.phoneAt = -Infinity;
    this.autoRpm = 0;          // 자동 페달 RPM. 0 = 끔
    this.revolutions = 0;      // 누적 바퀴 수 (게임이 읽고 쓴다)
  }

  reset() {
    this.lastKey = null;
    this.strokeTimes = [];
    this.smoothed = 0;
    this.revolutions = 0;
  }

  // 같은 키를 연속으로 누르면 무시 (번갈아 눌러야 페달이 돈다)
  press(key) {
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.strokeTimes.push(performance.now());
    if (this.strokeTimes.length > 10) this.strokeTimes.shift();
  }

  setSensor(connected) {
    if (connected === this.sensorOn) return;
    this.sensorOn = connected;
    this.sensorSeen = false;
    this.sensorRpm = 0;
    this.sensorAt = performance.now();
    this.zeroRun = 0;
    this.lzAt = -Infinity;
  }

  lzFrame(rpm) {
    this.lzAt = performance.now();
    this.lzRpm = rpm;
  }

  setPhone(connected) {
    this.phoneOn = connected;
    this.phoneRpm = 0;
    this.phoneAt = performance.now();
  }

  phoneFrame(rpm) {
    this.phoneAt = performance.now();
    this.phoneRpm = Number.isFinite(rpm) ? Math.max(0, Math.min(200, rpm)) : 0;
  }

  get lzLive() {
    return this.sensorOn && performance.now() - this.lzAt < Pedal.LZ_STALE_MS;
  }

  // 실제 페달은 밟는 중에도 가끔 0 RPM 프레임을 한두 개 낸다. SENSOR_ZERO_GRACE 개까지는 직전 값을 유지한다
  sensorFrame(rpm) {
    this.sensorAt = performance.now();
    this.sensorSeen = true;
    if (rpm > 0) this.zeroRun = 0;
    else if (this.sensorRpm > 0 && ++this.zeroRun <= Pedal.SENSOR_ZERO_GRACE) return;
    this.sensorRpm = rpm;
  }

  get source() {
    if (this.sensorOn) return this.lzLive ? 'sensor-wave' : 'sensor';
    if (this.phoneOn) return 'phone';
    if (this.autoRpm > 0) return 'auto';
    return 'keyboard';
  }

  rawRpm(now = performance.now()) {
    if (this.sensorOn) {
      if (this.lzLive) return this.lzRpm;
      if (now - this.sensorAt > Pedal.SENSOR_STALE_MS) return 0;
      return this.sensorSeen ? this.sensorRpm : this.smoothed;
    }
    if (this.phoneOn) return now - this.phoneAt > Pedal.PHONE_STALE_MS ? 0 : this.phoneRpm;
    if (this.autoRpm > 0) return this.autoRpm;
    const strokeTimes = this.strokeTimes;
    if (strokeTimes.length < 2) return 0;
    const since = now - strokeTimes[strokeTimes.length - 1];
    if (since > 2500) return 0;
    const intervals = [];
    for (let i = strokeTimes.length - 1; i > 0 && intervals.length < 4; i--) {
      if (now - strokeTimes[i - 1] > 3000) break;
      intervals.push(strokeTimes[i] - strokeTimes[i - 1]);
    }
    if (!intervals.length) return 0;
    const averageMs = intervals.reduce((sum, interval) => sum + interval, 0) / intervals.length;
    const halfRevMs = Math.max(averageMs, since); // 입력이 끊기면 서서히 느려진다
    return 60000 / (halfRevMs * 2);
  }

  // 매 프레임. 다듬은 RPM 을 돌려주고 누적 바퀴 수를 늘린다
  update(deltaSeconds) {
    const raw = this.rawRpm();
    const smoothingSeconds = this.lzLive ? 0.25 : this.sensorOn ? 0.5 : 0.25;
    this.smoothed = lerp(this.smoothed, raw, 1 - Math.exp(-deltaSeconds / smoothingSeconds));
    if (this.smoothed < 1) this.smoothed = raw < 1 ? 0 : this.smoothed;
    this.revolutions += (this.smoothed / 60) * deltaSeconds;
    return this.smoothed;
  }
}

Pedal.SENSOR_ZERO_GRACE = 3;
Pedal.SENSOR_STALE_MS = 4000;
Pedal.LZ_STALE_MS = 1000;
Pedal.PHONE_STALE_MS = 1500;
