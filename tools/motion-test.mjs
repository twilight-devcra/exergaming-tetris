// 휴대폰 페달 감지 시험 (js/pedal/motion-cadence.js): 흉내 낸 동작 여섯 가지를 60 RPM 박자로 보정하고,
// 40 → 60 → 90 → 60 RPM (10초씩) 으로 바꿔 가며 0.25초마다 읽는다. 바꾸고 5초 뒤부터 12% 넘게 틀린 읽기를 센다.
//   node tools/motion-test.mjs            동작마다 한 번, 1초마다 읽은 값
//   node tools/motion-test.mjs --summary  동작마다 다섯 가지 흔들림으로, 틀린 읽기 수만
import { MotionCadence, calibrateMotion } from '../js/pedal/motion-cadence.js';
// 앉아서 발을 번갈아 구른다, 휴대폰은 오른쪽 바지 주머니: 오른발 = 큰 충격, 왼발 = 작은 충격 (몸을 타고 온다)
// 한 바퀴 = 오른발 + 왼발. 박자마다 시각이 ±jitter 흔들리고 세기가 ±30% 다르다
let seed = 11; const setSeed = (v) => { seed = v; }; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
const g = 9.81;
function pulse(dt, size) {          // dt 초 뒤: 짧은 들림(0.25 s) + 떨림(12 Hz, 0.15 s)
  if (dt < 0 || dt > 0.45) return [0, 0];
  const lift = Math.sin(Math.PI * Math.min(1, dt / 0.25)) * (dt < 0.25 ? 1 : 0);
  const ring = dt > 0.2 ? Math.exp(-(dt - 0.2) / 0.05) * Math.sin(2 * Math.PI * 12 * (dt - 0.2)) : 0;
  return [size * (1.2 * lift + 2.5 * ring), size * (40 * lift + 30 * ring)];
}
// rpmAt(s) = 그때의 RPM. 충격 시각 목록을 먼저 만든다
function feetRecording(rpmAt, seconds, { jitter = 0.08, small = 0.35 } = {}) {
  const steps = [];
  for (let s = 0.3, right = true; s < seconds + 1; right = !right) {
    const half = 60 / rpmAt(s) / 2;
    steps.push({ at: s + half * jitter * 2 * rnd(), size: (right ? 1 : small) * (1 + 0.6 * rnd()) });
    s += half;
  }
  const out = [];
  for (let t = 0; t < seconds * 1000; t += 16 + Math.round(4 * rnd())) {
    const s = t / 1000;
    let acc = 0, gyro = 0;
    for (const step of steps) { const [a, w] = pulse(s - step.at, step.size); acc += a; gyro += w; }
    out.push([t, 0.15 * rnd() + 0.3 * acc, g * 0.2 + 0.15 * rnd() + 0.5 * acc, g * 0.98 + 0.15 * rnd() + acc, 3 * rnd() + gyro, 2 * rnd() + 0.3 * gyro, 2 * rnd()]);
  }
  return out;
}

const SUMMARY = process.argv.includes('--summary');
const g = 9.81, TAU = 2 * Math.PI;
// 휴대폰처럼 0.25초마다 읽고 1초마다 보인다
function readAll(cal, rec) {
  const m = new MotionCadence(cal);
  const reads = [];
  let next = 250;
  for (const [t, ...v] of rec) { m.sample(v, t); if (t >= next) { const r = m.rpm(t); if (next % 1000 === 0) reads.push(Math.round(r)); next += 250; } }
  return reads;
}
function phased(motion, rpmAt, seconds) {     // 박자가 바뀌어도 이어지는 위상
  const out = []; let p = 0, last = 0;
  for (let t = 0; t < seconds * 1000; t += 16 + Math.round(4 * rnd())) { p += rpmAt(t / 1000) / 60 * (t - last) / 1000; last = t; out.push([t, ...motion(p)]); }
  return out;
}
const motions = {
  'feet, phone in R pocket': (rpmAt, s) => feetRecording(rpmAt, s),
  'feet, equal pulses': (rpmAt, s) => feetRecording(rpmAt, s, { small: 0.9 }),
  'feet, sloppy timing': (rpmAt, s) => feetRecording(rpmAt, s, { jitter: 0.15 }),
  'hand circle': (rpmAt, s) => phased((p) => [3 * Math.cos(TAU * p) + 0.5 * rnd(), 3 * Math.sin(TAU * p) + 0.5 * rnd(), g + 0.5 * rnd(), 0, 0, 0], rpmAt, s),
  'wrist twist': (rpmAt, s) => phased((p) => [0.15 * Math.sin(TAU * p) + 0.2 * rnd(), 0.2 * rnd(), g + 0.2 * rnd(), 2 * rnd(), 120 * Math.sin(TAU * p) + 4 * rnd(), 2 * rnd()], rpmAt, s),
  'thigh on bike': (rpmAt, s) => phased((p) => { const a = 0.35 * Math.sin(TAU * p); return [0.3 * rnd(), g * Math.sin(a) + 0.3 * rnd(), g * Math.cos(a) + 0.3 * rnd(), 0, 60 * Math.cos(TAU * p), 0]; }, rpmAt, s),
};
const plan = (s) => (s < 10 ? 40 : s < 20 ? 60 : s < 30 ? 90 : s < 40 ? 60 : 0);
const bad = (reads) => reads.filter((r, i) => { const want = plan(i + 1 - 0.5); const s = i + 1; return s % 10 > 4 && Math.abs(r - want) > 0.12 * Math.max(want, 10); }).length;
if (SUMMARY) {
  let total = 0;
  for (const [name, make] of Object.entries(motions)) {
    const row = [];
    for (const s of [3, 5, 7, 11, 13]) {
      setSeed(s);
      const cal = calibrateMotion(make(() => 60, 12), 1000);
      if (cal.error) { row.push('E:' + cal.error); total += 22; continue; }
      const w = bad(readAll(cal, make(plan, 45)));
      row.push(w); total += w;
    }
    console.log(name.padEnd(26), row.join(' '));
  }
  console.log('total wrong', total);
  process.exit(0);
}
for (const [name, make] of Object.entries(motions)) {
  const cal = calibrateMotion(make(() => 60, 12), 1000);
  const head = cal.error ? `calib ERROR ${cal.error}` : `calib x${cal.cyclesPerRev} reads ${Math.round(cal.rpm)} q${cal.quality.toFixed(2)}`;
  console.log(`${name}  [${head}]`);
  for (const [label, c] of [['cal  ', cal.error ? null : cal], ['raw  ', null]]) {
    const reads = readAll(c, make(plan, 45));
    const fmt = [0, 10, 20, 30, 40].map((k) => reads.slice(k, k + 10).join(' ')).join(' | ');
    console.log(`   ${label} wrong ${String(bad(reads)).padStart(2)}/22 :: ${fmt}`);
  }
}
