// 페달 센서 연결, 원시 파형 케이던스, 시뮬레이션을 Pedal 하나로 묶는다.
// 센서 쪽 처리는 exergaming-web-prototype 의 js/main.js (bindLink · onPedalFrame · capTick) 와 같다.
import { Pedal } from './pedal.js';
import { NUS, PedalLink } from './pedal-link.js';
import { LzCadence } from './cadence-est.js';

export class PedalInput {
  constructor() {
    this.pedal = new Pedal();
    this.link = new PedalLink();
    this.lzCadence = new LzCadence();
    this.capAt = 0;
    this.onStatus = null; // (state, detail)
    this.link.onState = (state, detail) => {
      this.pedal.setSensor(state === 'ready');
      this.capAt = 0;
      this.lzCadence.reset();
      if (this.onStatus) this.onStatus(state, detail);
    };
    this.link.onWorkout = (workout) => this.pedal.sensorFrame(workout.rpm);
    this.link.onFrame = (raw, frame) => this.onPedalFrame(frame);
  }

  get supported() { return this.link.supported; }
  get connected() { return this.link.state === 'ready'; }

  toggleConnection() {
    if (this.link.wantLink) this.link.disconnect();
    else this.link.connect();
  }

  tryReconnect() {
    return this.link.reconnectRemembered();
  }

  // CAPD 프레임: [seq, 5샘플 × (lz, ly, gx, gz)] → 영교차 케이던스
  onPedalFrame(frame) {
    if (!frame || frame.name !== 'CAPD' || frame.values.length !== 21) return;
    const values = frame.values.map(Number);
    if (values.some((value) => !Number.isFinite(value))) return;
    const estimates = this.lzCadence.capd(values);
    if (estimates.stopped || estimates.zc > 0) this.pedal.lzFrame(estimates.stopped ? 0 : estimates.zc);
  }

  // 원시 파형 스트림(CAP)을 켜 둔다. 펌웨어가 300초 뒤 스스로 멈추므로 그 전에 다시 건다
  keepWaveStream(now) {
    if (this.link.state === 'ready' && (!this.capAt || now - this.capAt > 280000)) {
      this.capAt = now;
      this.link.send(NUS.command('CAP', [300])).catch(() => (this.capAt = 0));
    }
  }

  update(deltaSeconds) {
    this.keepWaveStream(performance.now());
    return this.pedal.update(deltaSeconds);
  }
}
