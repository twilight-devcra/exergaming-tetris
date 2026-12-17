// 휴대폰 움직임 센서로 페달 흉내 (phone.html): 되풀이되는 움직임의 박자 = 바퀴.
// 입력 한 번 = 여섯 값: 가속도(중력 포함, m/s²) x y z 와 회전 속도(°/s) α β γ. 회전은 GYRO_SCALE 을 곱해 가속도와 비슷한 크기로 맞춘다.
//
// 신호 하나를 만든다:
//   보정 없음: 가속도 세 축 가운데 가장 크게 흔들리는 축
//   보정 (calibrateMotion): 박자에 맞춰 원하는 동작을 하는 동안, 여섯 값에서 동작이 가장 크게 드러나는 방향 (주성분)
// 그 신호의 최근 WINDOW_MS 를 자기 상관으로 보고 '몇 ms 마다 같은 모양이 되풀이되는지' 를 찾는다.
// 한 번 한 번을 세지 않으므로 모양을 가리지 않는다: 둥근 흔들림도, 발을 구를 때의 짧은 충격 (뒤에 떨림이 남는) 도 된다.
// 한 주기와 두 주기가 둘 다 잘 맞으면 앞서 읽은 값에 가까운 쪽을 골라, 두 배와 절반 사이를 오가지 않는다.
const ema = (previous, value, dt, tau) => previous + (value - previous) * (1 - Math.exp(-dt / tau));

export const GYRO_SCALE = 0.05;      // 100°/s → 5 (손목을 돌리는 정도의 동작이 가속도와 비슷한 크기가 된다)
const MEAN_SECONDS = 1.5;            // 느린 평균 (중력과 자세) 을 빼고 본다
const POWER_SECONDS = 2;
const NOISE_SECONDS = 0.03;          // 아주 빠른 떨림을 거른다 (흔들림 크기는 이것으로)
const SHAPE_SECONDS = 0.08;          // 주기는 이만큼 더 고르게 한 모양으로 찾는다: 발을 구를 때 남는 떨림은 박자가 조금만 어긋나도 닮지 않는다
const STEP_MS = 20;                  // 자기 상관은 50 Hz 로 고르게 다시 뽑아서
const WINDOW_MS = 4000;              // 최근 4초까지 (긴 주기가 두 번 들어가게)
const SHORT_WINDOW_MS = 2500;        // 빠르게 되풀이하면 짧게 (주기의 3.5배): 박자를 바꿀 때 옛 박자가 빨리 빠진다
const WINDOW_REPEATS = 3.5;
const RECENT_MS = 1500;              // 최근 1.5초가 문턱보다 작으면 멈춘 것
const FIRST_MS = 3000;               // 움직이기 시작하고 이만큼 쌓여야 읽는다 (긴 주기가 두 번은 보이게)
const HOLD_MS = 1500;                // 되풀이가 잠깐 안 보이면 이만큼은 앞의 값
const JUMP = Math.log(1.35);         // 앞의 값과 이보다 크게 다르면 다음 번에도 그래야 믿는다
const BIG_JUMP = 1.8;                // 1.8배 넘게 뛰면 (두 배·절반 같은) 더 오래 이어져야 믿는다: 사람은 그렇게 갑자기 바꾸지 않는다
const BIG_UP_CONFIRM_MS = 1500;
const BIG_DOWN_CONFIRM_MS = 3000;    // 떨어지는 쪽은 더 오래: 박자를 바꾸는 동안은 옛 박자와 새 박자의 공배수 (더 긴 주기) 가 잘 맞아 보인다.
                                     // 정말 멈추면 흔들림 크기로 바로 0 이 된다
const FINE_RANGE = [0.55, 1.7];      // 빠른 읽기: 마지막 한 바퀴의 길이를 지금 박자의 이 배수 안에서 찾는다 (절반·두 배는 들어가지 않는다)
const FINE_MATCH = 0.5;              // 마지막 한 바퀴가 그 앞과 이만큼은 닮아야 빠른 읽기를 쓴다
const FINE_READS = 3;                // 빠른 읽기 세 번의 가운데 값
const REANCHOR_MS = 2500;            // 넓은 창이 이만큼 계속 다른 박자를 말하면 그쪽으로 옮긴다
const MATCH_SECONDS = 1.5;           // 닮은 정도 (자기 상관) 는 읽을 때마다 이만큼 평균한다: 우연히 두 주기가 더 닮아 보이는 것을 누른다
const MIN_PERIOD_MS = 200;           // 되풀이 주기: 300회/분 (한 바퀴에 두 번 흔들리면 150 RPM) …
const MAX_PERIOD_MS = 2000;          // … 30회/분
const MIN_AMPLITUDE = 0.3;           // 보정 없음: 이보다 작게 흔들리면 가만히 있는 것
const MIN_MATCH = 0.3;               // 이보다 덜 닮았으면 되풀이가 아니다

const toChannels = (sample) => [sample[0], sample[1], sample[2], (sample[3] || 0) * GYRO_SCALE, (sample[4] || 0) * GYRO_SCALE, (sample[5] || 0) * GYRO_SCALE];

const MIN_LAG = Math.round(MIN_PERIOD_MS / STEP_MS);
const MAX_LAG = Math.round(MAX_PERIOD_MS / STEP_MS);

// 고르게 뽑은 신호 x 의 자기 상관: r[lag] = 칸 lag 만큼 밀었을 때 닮은 정도 (-1–1). 볼 수 없는 칸 (신호의 절반보다 긴) 은 null
export function correlate(x) {
  const n = x.length;
  const mean = x.reduce((sum, value) => sum + value, 0) / n;
  const y = x.map((value) => value - mean);
  const r = new Array(MAX_LAG + 2).fill(null);
  for (let lag = MIN_LAG - 1; lag <= Math.min(MAX_LAG + 1, Math.floor(n / 2)); lag++) {
    let sum = 0, a = 0, b = 0;
    for (let i = 0; i + lag < n; i++) {
      sum += y[i] * y[i + lag];
      a += y[i] * y[i];
      b += y[i + lag] * y[i + lag];
    }
    r[lag] = a && b ? sum / Math.sqrt(a * b) : 0;
  }
  return r;
}

// 빠른 읽기: x 의 마지막 한 주기 (reference 칸) 를 lag 만큼 앞과 견주어, 가장 닮은 lag (= 마지막 한 바퀴의 길이) 를 찾는다.
// 범위를 reference 의 FINE_RANGE 배로 묶어 절반·두 배로 건너뛰지 않는다. → { lag, match } 또는 null
// length = 견줄 길이 (칸, 기본 가장 짧을 수 있는 한 바퀴): 박자가 빨라진 뒤에도 마지막 한 바퀴만 보게. 찾은 길이로 한 번 더 잰다
export function fineLag(x, reference, length = FINE_RANGE[0] * reference) {
  const n = x.length;
  length = Math.max(5, Math.round(length));
  const low = Math.max(MIN_LAG, Math.floor(FINE_RANGE[0] * reference));
  const high = Math.min(Math.ceil(FINE_RANGE[1] * reference), n - length - 2);
  if (high <= low + 1) return null;
  const segment = x.slice(n - length);
  const segMean = segment.reduce((sum, value) => sum + value, 0) / length;
  const r = [];
  for (let lag = low - 1; lag <= high + 1; lag++) {
    const other = x.slice(n - length - lag, n - lag);
    const otherMean = other.reduce((sum, value) => sum + value, 0) / length;
    let sum = 0, a = 0, b = 0;
    for (let i = 0; i < length; i++) {
      const p = segment[i] - segMean;
      const q = other[i] - otherMean;
      sum += p * q;
      a += p * p;
      b += q * q;
    }
    r[lag] = a && b ? sum / Math.sqrt(a * b) : 0;
  }
  let best = low;
  for (let lag = low; lag <= high; lag++) if (r[lag] > r[best]) best = lag;
  const curve = r[best - 1] - 2 * r[best] + r[best + 1];
  const shift = curve < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (r[best - 1] - r[best + 1]) / curve)) : 0;
  return { lag: best + shift, match: r[best] };
}

// 자기 상관 r 에서 되풀이 주기 (칸 수, 소수) 를 찾는다. previous = 앞서 찾은 주기 (칸 수) 또는 null
// → { lag, match } 또는 null
export function findPeriod(r, previous = null) {
  const minLag = MIN_LAG;
  const maxLag = Math.min(MAX_LAG, r.findLastIndex((value) => value !== null) - 1);
  if (maxLag <= minLag + 2) return null;
  const peaks = [];
  for (let lag = minLag; lag <= maxLag; lag++) {
    if (r[lag] > MIN_MATCH && r[lag] >= r[lag - 1] && r[lag] >= r[lag + 1]) {
      // 봉우리 꼭대기를 포물선으로 어림해 칸 사이 값까지
      const curve = r[lag - 1] - 2 * r[lag] + r[lag + 1];
      const shift = curve < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (r[lag - 1] - r[lag + 1]) / curve)) : 0;
      peaks.push({ lag: lag + shift, match: r[lag] });
    }
  }
  if (!peaks.length) return null;
  const best = Math.max(...peaks.map((peak) => peak.match));
  // 더 짧고 거의 같이 잘 맞는 주기의 배수 (2–6배) 는 후보가 아니다
  const multiple = (peak) => peaks.some((short) => short.lag < peak.lag && short.match >= 0.8 * peak.match
    && Math.round(peak.lag / short.lag) >= 2 && Math.abs(peak.lag / short.lag - Math.round(peak.lag / short.lag)) < 0.12);
  const candidates = peaks.filter((peak) => !multiple(peak));
  if (previous) {
    // 앞서 읽은 주기에 가까운 것이 꽤 잘 맞으면 그것 (±35%): 두 배·절반으로 건너뛰지 않는다
    const near = candidates.filter((peak) => peak.match >= 0.6 * best)
      .reduce((a, b) => (Math.abs(Math.log(a.lag / previous)) <= Math.abs(Math.log(b.lag / previous)) ? a : b));
    if (Math.abs(Math.log(near.lag / previous)) < Math.log(1.35)) return near;
  }
  // 잘 맞는 것 가운데 가장 짧은 주기. 읽던 박자가 바뀌는 중이면 (앞의 주기가 사라졌다) 조금 덜 맞아도 짧은 쪽:
  // 바뀌는 동안은 옛 박자와 새 박자의 공배수가 가장 잘 맞아 보인다
  const floor = previous ? 0.6 : 0.8;
  return candidates.find((peak) => peak.match >= floor * best) || peaks.find((peak) => peak.match === best);
}

export class MotionCadence {
  // calibration: calibrateMotion 의 결과 (없으면 보정 없음)
  constructor(calibration = null) {
    this.calibration = calibration;
    this.reset();
  }

  reset() {
    this.mean = null;          // 값마다 느린 평균
    this.power = [0, 0, 0];    // 보정 없음: 가속도 축마다 흔들림 크기
    this.axis = 0;
    this.smooth = 0;
    this.shape = 0;
    this.lastT = null;
    this.history = [];         // [t, 신호] 최근 WINDOW_MS
    this.period = null;        // 넓은 창이 정한 되풀이 주기 (칸 수): 빠른 읽기가 이 둘레에서만 찾는다
    this.lastRpm = 0;
    this.lastRpmT = null;
    this.good = 0;             // 마지막으로 믿은 RPM 과 그때
    this.goodT = -Infinity;
    this.pending = null;       // 크게 바뀐 값: 다음 번에도 비슷하면 믿는다
    this.movingSince = null;
    this.match = null;         // 평균한 자기 상관
    this.matchT = null;
    this.fine = [];            // 최근 빠른 읽기 (칸 수)
    this.disagreeSince = null;
    this.revolutions = 0;
    this.amplitude = 0;        // 최근 RECENT_MS 의 흔들림 (RMS). 화면에 신호 세기로 보인다
    this.threshold = this.calibration ? 0.3 * this.calibration.rms : MIN_AMPLITUDE;
  }

  get cyclesPerRev() { return this.calibration?.cyclesPerRev || 1; }

  // sample = [ax, ay, az, α, β, γ] (회전이 없으면 0), t = ms
  sample(sample, t) {
    const v = toChannels(sample);
    if (v.some((value) => !Number.isFinite(value))) return;
    if (this.mean === null || this.lastT === null || t - this.lastT > 1000) {
      this.mean = v.slice();
      this.lastT = t;
      this.history = [];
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
    } else {
      d.slice(0, 3).forEach((value, i) => { this.power[i] = ema(this.power[i], value * value, dt, POWER_SECONDS); });
      const best = this.power.indexOf(Math.max(...this.power));
      if (best !== this.axis && this.power[best] > 1.5 * this.power[this.axis]) this.axis = best;
      signal = d[this.axis];
    }
    this.smooth = ema(this.smooth, signal, dt, NOISE_SECONDS);
    this.shape = ema(this.shape, signal, dt, SHAPE_SECONDS);
    this.history.push([t, this.smooth, this.shape]);
    while (this.history.length && this.history[0][0] < t - WINDOW_MS) this.history.shift();
  }

  // 지금 RPM. 0.25초쯤마다 부른다 (부를 때마다 바퀴 수도 쌓는다)
  rpm(t) {
    const rpm = this.estimate(t);
    if (this.lastRpmT !== null && t > this.lastRpmT) this.revolutions += ((rpm + this.lastRpm) / 2 / 60) * ((t - this.lastRpmT) / 1000);
    this.lastRpm = rpm;
    this.lastRpmT = t;
    return rpm;
  }

  estimate(t) {
    const history = this.history;
    if (history.length < 20 || t - history[history.length - 1][0] > 500) return this.stop();
    // 최근 1.5초가 문턱보다 작으면 멈춘 것
    const recent = history.filter(([time]) => time >= t - RECENT_MS);
    this.amplitude = Math.sqrt(recent.reduce((sum, [, s]) => sum + s * s, 0) / Math.max(1, recent.length));
    if (this.amplitude < this.threshold) return this.stop();
    this.movingSince ??= t;
    if (t - this.movingSince < FIRST_MS) return 0;
    // 움직이기 시작한 뒤만 본다 (멈춰 있던 때는 되풀이를 흐린다). 빠르게 되풀이하는 중이면 더 짧게
    const span = this.period ? Math.min(WINDOW_MS, Math.max(SHORT_WINDOW_MS, WINDOW_REPEATS * this.period * STEP_MS)) : WINDOW_MS;
    const from = Math.max(history[0][0], this.movingSince - 500, t - span);
    const rows = history.filter(([time]) => time >= from).map(([time, , shape]) => [time, shape]);
    const r = correlate(resample(rows, rows[0][0], rows[rows.length - 1][0]));
    if (this.match) {
      const keep = Math.exp(-Math.max(0, t - this.matchT) / 1000 / MATCH_SECONDS);
      this.match = r.map((value, lag) => (value === null ? this.match[lag] : this.match[lag] === null ? value : keep * this.match[lag] + (1 - keep) * value));
    } else {
      this.match = r;
    }
    this.matchT = t;
    const found = findPeriod(this.match, this.period);
    if (!found) return t - this.goodT < HOLD_MS ? this.good : 0;
    // 넓은 창은 '어느 박자인가' (두 배·절반이 아닌가) 를 정한다. 그 둘레에서 마지막 한 바퀴의 길이를 재면
    // 박자가 바뀐 것이 한 바퀴쯤 뒤에 보인다 (넓은 창은 옛 박자가 창에서 빠질 때까지 몇 초 걸린다)
    const all = history.filter(([time]) => time >= this.movingSince - 500).map(([time, , shape]) => [time, shape]);
    const x = resample(all, all[0][0], all[all.length - 1][0]);
    // 빠른 읽기가 묶이는 박자 (닻): 넓은 창이 앞의 닻이나 빠른 읽기와 맞을 때만 옮긴다. 박자를 바꾸는 동안 넓은 창은
    // 잠깐 옛 박자와 새 박자의 공배수를 말한다. 그래도 REANCHOR_MS 넘게 계속 다르면 옮긴다 (정말 다른 박자)
    let anchor = this.period ?? found.lag;
    const near = (a, b) => Math.abs(Math.log(a / b)) < JUMP;
    const lastFine = this.fine.length ? this.fine[this.fine.length - 1] : null;
    if (near(found.lag, anchor) || (lastFine && near(found.lag, lastFine))) {
      anchor = found.lag;
      this.disagreeSince = null;
    } else {
      this.disagreeSince ??= t;
      if (t - this.disagreeSince > REANCHOR_MS) {
        anchor = found.lag;
        this.disagreeSince = null;
        this.fine = [];
      }
    }
    let fine = fineLag(x, anchor);
    if (fine) fine = fineLag(x, anchor, fine.lag) || fine; // 찾은 한 바퀴 길이로 다시
    let lag = anchor;
    if (fine && fine.match >= FINE_MATCH) {
      this.fine.push(fine.lag);
      if (this.fine.length > FINE_READS) this.fine.shift();
      lag = [...this.fine].sort((a, b) => a - b)[Math.floor(this.fine.length / 2)];
    } else {
      this.fine = [];
    }
    const rpm = 60000 / (lag * STEP_MS * this.cyclesPerRev);
    if (this.good > 0 && Math.abs(Math.log(rpm / this.good)) > JUMP) {
      // 크게 바뀌었다: 다음 번에도 비슷해야 믿는다. 1.8배 넘게 뛰었으면 더 오래
      const big = Math.max(rpm, this.good) / Math.min(rpm, this.good) >= BIG_JUMP;
      const same = this.pending && Math.abs(Math.log(rpm / this.pending.rpm)) < Math.log(1.15);
      if (!same) this.pending = { rpm, since: t };
      else this.pending.rpm = rpm;
      const needed = !big ? 1 : rpm < this.good ? BIG_DOWN_CONFIRM_MS : BIG_UP_CONFIRM_MS;
      if (!same || t - this.pending.since < needed) return this.good;
    }
    this.pending = null;
    this.period = anchor; // 빠른 읽기는 닻에 묶는다: 빠른 읽기만 따라가면 절반·두 배로 조금씩 흘러간다
    this.good = rpm;
    this.goodT = t;
    return rpm;
  }

  stop() {
    this.period = null;
    this.good = 0;
    this.pending = null;
    this.movingSince = null;
    this.match = null;
    this.fine = [];
    this.disagreeSince = null;
    return 0;
  }
}

// [t, s] 줄을 STEP_MS 마다 고르게 다시 뽑는다
function resample(rows, from, to) {
  const out = [];
  for (let t = from, i = 0; t <= to; t += STEP_MS) {
    while (i < rows.length - 2 && rows[i + 1][0] < t) i++;
    const [ta, a] = rows[i];
    const [tb, b] = rows[Math.min(i + 1, rows.length - 1)];
    out.push(a + (b - a) * Math.min(1, Math.max(0, (t - ta) / Math.max(1, tb - ta))));
  }
  return out;
}

// 보정: samples = [[t, ax, ay, az, α, β, γ], …] (박자에 맞춰 움직인 동안), beatMs = 한 박자 (= 한 바퀴) 의 길이.
// → { direction, rms, cyclesPerRev, periodMs, quality, rpm, beatRpm } 또는 { error: '…' }
//   rpm = 같은 기록을 실제처럼 다시 읽은 값의 가운데 값 (박자 beatRpm 과 같아야 한다)
export function calibrateMotion(samples, beatMs) {
  if (samples.length < 100) return { error: 'too-short' };
  // 실제로 쓸 때와 같이 느린 평균을 빼고 떨림을 거른다. 처음 2초 (평균이 자리 잡는 동안) 는 버린다
  const start = samples[0][0];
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
  const signal = rows.map(({ t, d }) => [t, d.reduce((sum, value, i) => sum + value * direction[i], 0)]);
  const rms = Math.sqrt(signal.reduce((sum, [, s]) => sum + s * s, 0) / signal.length);
  if (rms < 0.2) return { error: 'still' };

  // 실제로 쓸 때 처음 읽는 것과 같은 방법으로 되풀이 주기를 찾는다 (기록 전체를, 같은 만큼 고르게 해서)
  let shape = 0;
  const shaped = signal.map(([t, s], i) => [t, (shape = ema(shape, s, i ? Math.max(1, t - signal[i - 1][0]) / 1000 : 0.016, SHAPE_SECONDS - NOISE_SECONDS))]);
  const found = findPeriod(correlate(resample(shaped, shaped[0][0], shaped[shaped.length - 1][0])));
  if (!found) return { error: 'irregular' };
  const periodMs = found.lag * STEP_MS;
  const quality = found.match;
  if (quality < 0.4) return { error: 'irregular', quality };
  const ratio = beatMs / periodMs;
  if (ratio < 0.7) return { error: 'too-slow', periodMs };
  const cyclesPerRev = Math.round(ratio);
  if (cyclesPerRev > 3 || Math.abs(ratio - cyclesPerRev) > 0.3) return { error: 'off-beat', periodMs };

  // 이 보정으로 같은 기록을 실제처럼 (0.25초마다) 다시 읽어 본다: 박자와 맞아야 한다
  const calibration = { direction, rms, cyclesPerRev, periodMs, quality };
  const check = new MotionCadence(calibration);
  const reads = [];
  let next = start + 250;
  for (const [t, ...raw] of samples) {
    check.sample(raw, t);
    if (t >= next) {
      const rpm = check.rpm(t);
      if (t - start >= 6000) reads.push(rpm); // 앞 6초: 평균과 4초 창이 차는 동안
      next += 250;
    }
  }
  const sorted = reads.sort((a, b) => a - b);
  const rpm = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
  return { ...calibration, rpm, beatRpm: 60000 / beatMs };
}
