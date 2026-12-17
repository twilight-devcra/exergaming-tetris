// 휴대폰 가속도 센서로 페달 흉내 (phone.html): 되풀이되는 움직임 한 번 = 한 바퀴.
// 허벅지에 붙인 휴대폰은 한 바퀴에 한 번 위아래로 기울고, 손에 들고 원을 그리면 한 바퀴에 한 번 흔들린다.
// 둘 다 '가장 크게 흔들리는 축'의 값이 평균을 위아래로 한 번 지나간다. 그 축을 골라 위로 넘을 때를 센다.
// 입력은 accelerationIncludingGravity (m/s², 중력 포함). 시각은 ms.
const ema = (previous, value, dt, tau) => previous + (value - previous) * (1 - Math.exp(-dt / tau));

export class MotionCadence {
  constructor() {
    this.reset();
  }

  reset() {
    this.mean = null;          // 축마다 느린 평균 (중력과 자세)
    this.power = [0, 0, 0];    // 축마다 흔들림 크기 (제곱 평균)
    this.axis = 0;
    this.smooth = 0;
    this.high = false;
    this.lastT = null;
    this.lastRise = null;
    this.periods = [];
    this.revolutions = 0;
    this.amplitude = 0;        // 지금 고른 축의 흔들림 (RMS, m/s²). 화면에 신호 세기로 보인다
  }

  sample(x, y, z, t) {
    const v = [x, y, z];
    if (v.some((value) => !Number.isFinite(value))) return;
    if (this.mean === null || this.lastT === null || t - this.lastT > 1000) {
      this.mean = v.slice();
      this.lastT = t;
      return;
    }
    const dt = Math.max(1, t - this.lastT) / 1000;
    this.lastT = t;
    const d = v.map((value, i) => {
      this.mean[i] = ema(this.mean[i], value, dt, MotionCadence.MEAN_SECONDS);
      return value - this.mean[i];
    });
    d.forEach((value, i) => { this.power[i] = ema(this.power[i], value * value, dt, MotionCadence.POWER_SECONDS); });
    // 더 크게 흔들리는 축이 분명할 때만 바꾼다 (두 축이 비슷하면 왔다 갔다 하지 않게)
    const best = this.power.indexOf(Math.max(...this.power));
    if (best !== this.axis && this.power[best] > 1.5 * this.power[this.axis]) this.axis = best;
    this.smooth = ema(this.smooth, d[this.axis], dt, MotionCadence.NOISE_SECONDS);
    this.amplitude = Math.sqrt(this.power[this.axis]);
    const threshold = Math.max(MotionCadence.MIN_AMPLITUDE, 0.5 * this.amplitude);
    if (!this.high && this.smooth > threshold) {
      this.high = true;
      this.rise(t);
    } else if (this.high && this.smooth < -threshold) {
      this.high = false;
    }
  }

  rise(t) {
    if (this.lastRise !== null) {
      const period = t - this.lastRise;
      if (period < MotionCadence.MIN_PERIOD_MS) return; // 너무 빠르다: 흔들림 잡음
      if (period < MotionCadence.MAX_PERIOD_MS) {
        this.periods.push(period);
        if (this.periods.length > 3) this.periods.shift();
      } else {
        this.periods = [];
      }
    }
    this.lastRise = t;
    this.revolutions += 1;
  }

  // 최근 세 바퀴 주기의 가운데 값. 멈추면 (마지막 바퀴 뒤로 한 바퀴의 두 배, 적어도 2.5초) 0
  rpm(t) {
    if (!this.periods.length || this.lastRise === null) return 0;
    const sorted = [...this.periods].sort((a, b) => a - b);
    const period = sorted[Math.floor(sorted.length / 2)];
    if (t - this.lastRise > Math.max(2500, 2 * period)) return 0;
    return 60000 / Math.max(period, t - this.lastRise);
  }
}

MotionCadence.MEAN_SECONDS = 1.5;
MotionCadence.POWER_SECONDS = 2;
MotionCadence.NOISE_SECONDS = 0.04;
MotionCadence.MIN_AMPLITUDE = 0.4;   // m/s². 이보다 작게 흔들리면 가만히 있는 것
MotionCadence.MIN_PERIOD_MS = 330;   // 180 RPM
MotionCadence.MAX_PERIOD_MS = 4000;  // 15 RPM
