// 휴대폰 움직임 센서로 페달 흉내 (phone.html): 되풀이되는 움직임 = 바퀴.
// 입력 한 번 = 여섯 값: 가속도(중력 포함, m/s²) x y z 와 회전 속도(°/s) α β γ. 회전은 GYRO_SCALE 을 곱해 가속도와 비슷한 크기로 맞춘다.
//
// 보정 없음: 가속도 세 축 가운데 가장 크게 흔들리는 축을 골라, 그 값이 평균을 위로 넘을 때마다 한 바퀴.
// 보정 (calibrateMotion): 박자에 맞춰 10초쯤 원하는 동작을 하면
//   - 여섯 값에서 동작이 가장 크게 드러나는 방향 (주성분) 을 찾고, 그 방향으로 비춘 값 하나만 본다
//   - 그 값의 크기로 '가만히 있음' 문턱을 정하고
//   - 한 박자 (= 한 바퀴) 에 몇 번 흔들리는지 (1–3) 를 센다
// 어느 쪽이든 평균을 위로 넘는 순간 (위아래 문턱을 둔다) 이 한 번 흔들림이다.
const ema = (previous, value, dt, tau) => previous + (value - previous) * (1 - Math.exp(-dt / tau));

export const GYRO_SCALE = 0.05;      // 100°/s → 5 (손목을 돌리는 정도의 동작이 가속도와 비슷한 크기가 된다)
const MEAN_SECONDS = 1.5;
const POWER_SECONDS = 2;
const NOISE_SECONDS = 0.04;
const MIN_AMPLITUDE = 0.4;           // 보정 없음: 이보다 작게 흔들리면 가만히 있는 것
const MIN_PERIOD_MS = 330;           // 한 번 흔들림이 이보다 빠르면 잡음 (180회/분)
const MAX_PERIOD_MS = 4000;

const toChannels = (sample) => [sample[0], sample[1], sample[2], (sample[3] || 0) * GYRO_SCALE, (sample[4] || 0) * GYRO_SCALE, (sample[5] || 0) * GYRO_SCALE];

export class MotionCadence {
  // calibration: calibrateMotion 의 결과 (없으면 보정 없음)
  constructor(calibration = null) {
    this.calibration = calibration;
    this.reset();
  }

  reset() {
    this.mean = null;          // 값마다 느린 평균 (중력과 자세)
    this.power = [0, 0, 0];    // 보정 없음: 가속도 축마다 흔들림 크기 (제곱 평균)
    this.livePower = 0;        // 보정: 비춘 값의 흔들림 크기
    this.axis = 0;
    this.smooth = 0;
    this.high = false;
    this.lastT = null;
    this.lastRise = null;
    this.periods = [];
    this.cycles = 0;
    this.amplitude = 0;        // 지금 보는 값의 흔들림 (RMS). 화면에 신호 세기로 보인다
    this.threshold = MIN_AMPLITUDE;
  }

  get cyclesPerRev() { return this.calibration?.cyclesPerRev || 1; }
  get revolutions() { return Math.floor(this.cycles / this.cyclesPerRev); }

  // sample = [ax, ay, az, α, β, γ] (회전이 없으면 0), t = ms
  sample(sample, t) {
    const v = toChannels(sample);
    if (v.some((value) => !Number.isFinite(value))) return;
    if (this.mean === null || this.lastT === null || t - this.lastT > 1000) {
      this.mean = v.slice();
      this.lastT = t;
      return;
    }
    const dt = Math.max(1, t - this.lastT) / 1000;
    this.lastT = t;
    const d = v.map((value, i) => {
      this.mean[i] = ema(this.mean[i], value, dt, MEAN_SECONDS);
      return value - this.mean[i];
    });
    let signal;
    if (this.calibration) {
      signal = d.reduce((sum, value, i) => sum + value * this.calibration.direction[i], 0);
      this.livePower = ema(this.livePower, signal * signal, dt, POWER_SECONDS);
      this.amplitude = Math.sqrt(this.livePower);
      // 보정 때 크기의 30% 밑은 가만히 있는 것. 크게 움직이면 문턱도 따라 오른다
      this.threshold = Math.max(0.3 * this.calibration.rms, 0.5 * this.amplitude);
    } else {
      d.slice(0, 3).forEach((value, i) => { this.power[i] = ema(this.power[i], value * value, dt, POWER_SECONDS); });
      // 더 크게 흔들리는 축이 분명할 때만 바꾼다 (두 축이 비슷하면 왔다 갔다 하지 않게)
      const best = this.power.indexOf(Math.max(...this.power));
      if (best !== this.axis && this.power[best] > 1.5 * this.power[this.axis]) this.axis = best;
      signal = d[this.axis];
      this.amplitude = Math.sqrt(this.power[this.axis]);
      this.threshold = Math.max(MIN_AMPLITUDE, 0.5 * this.amplitude);
    }
    this.smooth = ema(this.smooth, signal, dt, NOISE_SECONDS);
    if (!this.high && this.smooth > this.threshold) {
      this.high = true;
      this.rise(t);
    } else if (this.high && this.smooth < -this.threshold) {
      this.high = false;
    }
  }

  rise(t) {
    if (this.lastRise !== null) {
      const period = t - this.lastRise;
      if (period < MIN_PERIOD_MS) return;
      if (period < MAX_PERIOD_MS) {
        this.periods.push(period);
        if (this.periods.length > 3 * this.cyclesPerRev) this.periods.shift();
      } else {
        this.periods = [];
      }
    }
    this.lastRise = t;
    this.cycles += 1;
  }

  // 최근 흔들림 주기의 가운데 값 × 한 바퀴에 흔들리는 수. 멈추면 (한 바퀴의 두 배, 적어도 2.5초) 0
  rpm(t) {
    if (!this.periods.length || this.lastRise === null) return 0;
    const sorted = [...this.periods].sort((a, b) => a - b);
    const period = sorted[Math.floor(sorted.length / 2)] * this.cyclesPerRev;
    if (t - this.lastRise > Math.max(2500, 2 * period)) return 0;
    return 60000 / Math.max(period, (t - this.lastRise) * this.cyclesPerRev); // 끊기면 서서히 느려진다
  }
}

// 보정: samples = [[t, ax, ay, az, α, β, γ], …] (박자에 맞춰 움직인 동안), beatMs = 한 박자 (= 한 바퀴) 의 길이.
// → { direction, rms, cyclesPerRev, periodMs, quality, rpm } 또는 { error: '…' }
export function calibrateMotion(samples, beatMs) {
  if (samples.length < 100) return { error: 'too-short' };
  // 실제로 쓸 때와 같이 느린 평균을 빼고, 처음 2초 (평균이 자리 잡는 동안) 는 버린다
  const start = samples[0][0];
  // 떨림 (잡음) 은 실제처럼 걸러서 본다: 걸러지지 않는 큰 떨림이 동작보다 크게 보이지 않게
  let mean = null;
  let smooth = null;
  let lastT = null;
  const rows = [];
  for (const [t, ...raw] of samples) {
    const v = toChannels(raw);
    if (v.some((value) => !Number.isFinite(value))) continue;
    if (mean === null) { mean = v.slice(); smooth = new Array(6).fill(0); lastT = t; continue; }
    const dt = Math.max(1, t - lastT) / 1000;
    lastT = t;
    const d = v.map((value, i) => {
      mean[i] = ema(mean[i], value, dt, MEAN_SECONDS);
      smooth[i] = ema(smooth[i], value - mean[i], dt, NOISE_SECONDS);
      return smooth[i];
    });
    if (t - start >= 2000) rows.push({ t, d });
  }
  if (rows.length < 100) return { error: 'too-short' };

  // 주성분: 공분산 행렬의 가장 큰 고유 벡터 (거듭제곱법)
  const n = 6;
  const cov = Array.from({ length: n }, () => new Array(n).fill(0));
  for (const { d } of rows) for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) cov[i][j] += d[i] * d[j] / rows.length;
  let direction = [1, 1, 1, 1, 1, 1].map((value, i) => value + i * 0.01);
  for (let k = 0; k < 100; k++) {
    const next = cov.map((row) => row.reduce((sum, value, j) => sum + value * direction[j], 0));
    const length = Math.hypot(...next) || 1;
    direction = next.map((value) => value / length);
  }
  const signal = rows.map(({ t, d }) => ({ t, s: d.reduce((sum, value, i) => sum + value * direction[i], 0) }));
  const rms = Math.sqrt(signal.reduce((sum, { s }) => sum + s * s, 0) / signal.length);
  if (rms < 0.3) return { error: 'still' };

  // 50 Hz 로 고르게 다시 뽑아 자기 상관으로 흔들림 주기를 찾는다
  const step = 20;
  const even = [];
  for (let t = signal[0].t, i = 0; t <= signal[signal.length - 1].t; t += step) {
    while (i < signal.length - 2 && signal[i + 1].t < t) i++;
    const a = signal[i];
    const b = signal[i + 1];
    even.push(a.s + (b.s - a.s) * Math.min(1, Math.max(0, (t - a.t) / Math.max(1, b.t - a.t))));
  }
  const energy = even.reduce((sum, value) => sum + value * value, 0);
  const correlations = [];
  for (let lag = Math.round(MIN_PERIOD_MS / step); lag <= Math.min(MAX_PERIOD_MS / step, even.length / 2); lag++) {
    let sum = 0;
    for (let i = 0; i + lag < even.length; i++) sum += even[i] * even[i + lag];
    correlations.push({ lag, r: (sum / (even.length - lag)) / (energy / even.length) });
  }
  // 주기의 배수도 똑같이 높게 나온다: 가장 높은 값의 80% 를 넘는 첫 봉우리
  const peaks = correlations.filter((c, i) => i > 0 && i < correlations.length - 1 && c.r >= correlations[i - 1].r && c.r >= correlations[i + 1].r);
  if (!peaks.length) return { error: 'irregular' };
  const top = Math.max(...peaks.map((c) => c.r));
  const first = peaks.find((c) => c.r >= 0.8 * top);
  const periodMs = first.lag * step;
  const quality = first.r;
  if (quality < 0.4) return { error: 'irregular', quality };
  const ratio = beatMs / periodMs;
  if (ratio < 0.7) return { error: 'too-slow', periodMs };
  const cyclesPerRev = Math.round(ratio);
  if (cyclesPerRev > 3 || Math.abs(ratio - cyclesPerRev) > 0.3) return { error: 'off-beat', periodMs };

  // 이 보정으로 같은 기록을 다시 세어 본다: 박자와 맞아야 한다
  const calibration = { direction, rms, cyclesPerRev, periodMs, quality };
  const check = new MotionCadence(calibration);
  for (const [t, ...raw] of samples) check.sample(raw, t);
  const seconds = (samples[samples.length - 1][0] - start) / 1000;
  return { ...calibration, rpm: check.rpm(samples[samples.length - 1][0]), counted: check.revolutions, expected: seconds * 1000 / beatMs };
}
