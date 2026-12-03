// V3r 레이스: V3c 블록 컨베이어 규칙 위에 3분 거리 경주를 얹는다 (기록과 겨루는 비동기 대전).
// - 페달 바퀴만큼 앞으로 간다 (목표 RPM 의 130% 까지만 센다).
// - 줄을 지우면 그 줄이 주는 점수에 비례해 속도가 붙었다가 줄어든다 (부스트).
// - 꼭대기까지 쌓이면 끝나지 않고 크래시: 아래 줄을 덜어내고 몇 초 멈춘 뒤 다시 달린다.
// - 방해 줄은 코스의 위험이다. 코스는 구간마다 방해 줄 간격과 줄 수가 다르다. 한 주 동안 모두 같은 코스(같은 시드)를 달린다.
// - 다른 기록: 라이벌(내 최고, 반 1위, 1위)은 늘 거리 차이를 보여 주고, 그 밖에는 지금 나와 비슷한 거리의 기록을 보여 준다.
// 결승선은 없다. 3분 동안 간 거리가 점수다.
import { clamp } from './base.js';
import { ConveyorSupply } from './v3c-conveyor.js';
import { PieceSupply } from './v3-supply.js';
import { THEME, withAlpha } from '../draw.js';
import { BOARD_WIDTH, BOARD_HEIGHT } from '../engine.js';
import { weekStart } from '../storage.js';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// 코스: 구간마다 { 끝(초), 이름, 방해 줄 간격(초), 한 번에 올라오는 줄 수 }
export const COURSES = [
  {
    id: 'riverside',
    name: '강변 코스',
    segments: [
      { until: 40, name: '평지', junkSeconds: 12, rows: 1 },
      { until: 80, name: '언덕', junkSeconds: 9, rows: 1 },
      { until: 100, name: '자갈길', junkSeconds: 4, rows: 1 },
      { until: 150, name: '오르막', junkSeconds: 7, rows: 1 },
      { until: 180, name: '결승 구간', junkSeconds: 8, rows: 2 },
    ],
  },
];

// 시드로 정해지는 난수 (봇 기록을 매번 같게)
function seededRandom(seed) {
  let state = (seed % 2147483647) || 1;
  return () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
}

// 기록의 t 초 거리 (초마다 적힌 거리 사이를 잇는다)
function distanceAt(trace, seconds) {
  if (!trace.length) return 0;
  const index = Math.floor(seconds);
  if (index >= trace.length - 1) return trace[trace.length - 1];
  const fraction = seconds - index;
  return trace[index] + (trace[index + 1] - trace[index]) * fraction;
}

export class RaceSupply extends ConveyorSupply {
  constructor(game) {
    super(game);
    game.settings.maxSeconds = RaceSupply.RACE_SECONDS;
    this.course = COURSES[Math.floor(game.seed / WEEK_MS) % COURSES.length];
    this.junkTimer = Infinity;  // V3 의 방해 줄 타이머는 쓰지 않는다 (코스가 정한다)
    this.segmentIndex = 0;
    this.hazardTimer = this.course.segments[0].junkSeconds;
    this.distance = 0;
    this.spurts = [];           // 진행 중인 부스트 { meters, duration, age }
    this.boost = 0;             // 지금 부스트 속도 (m/s)
    this.pedalSpeed = 0;        // 화면용 (m/s)
    this.crash = 0;             // 크래시로 멈춘 남은 시간
    this.crashes = 0;
    this.trace = [0];           // 초마다 거리
    this.rivals = [];           // { id, label, trace, color }
    this.pool = this.makeBots(); // 비슷한 거리를 찾을 후보
    this.useBotRivals();
    this.sides = new Map();     // 추월 판단용: 기록 id → 내가 앞(1) / 뒤(-1)
    this.showDropMarker = false; // 투입구 자리로 보드 둘레 길이 지나간다
    // 연출용 상태 (시각은 모두 game.elapsed 기준이라 일시정지 중에는 멈춘다)
    this.place = null;          // 지금 순위
    this.placeChange = null;    // { direction: 1 오름 / -1 내림, from, at }
    this.lap = 0;               // 끝낸 바퀴 수
    this.lapStartedAt = 0;
    this.lapFlashAt = null;
    this.rings = [];            // 길 위에 퍼지는 고리 { meters, color, at, big }
    this.bannerAt = new Map();  // 라이벌마다 마지막 배너 시각 (너무 자주 뜨지 않게)
    this.rowY = new Map();      // 순위표 줄의 화면 위치 (자리를 바꿀 때 미끄러진다)
    this.lastPanelTime = null;
  }

  // 같은 학년·같은 코스(이번 주)의 기록으로 라이벌과 후보를 채운다. main 이 판을 시작할 때 부른다
  loadField(player, games) {
    const sameCourse = games.filter((record) => record.variantId === RaceSupply.id && record.seed === this.game.seed
      && record.grade === player.grade && Array.isArray(record.distanceTrace));
    const isMe = (record) => record.classNo === player.classNo && record.studentNo === player.studentNo;
    const bestByStudent = new Map();
    for (const record of sameCourse) {
      const key = `${record.classNo}-${record.studentNo}`;
      if (!bestByStudent.has(key) || bestByStudent.get(key).score < record.score) bestByStudent.set(key, record);
    }
    const others = [...bestByStudent.values()].filter((record) => !isMe(record)).sort((a, b) => b.score - a.score);
    const mine = [...bestByStudent.values()].find(isMe);
    const rivals = [];
    const asRider = (record, label, color) => ({ id: record.id, label, trace: record.distanceTrace, color });
    if (mine) rivals.push(asRider(mine, 'PB', THEME.good));
    const classBest = others.find((record) => record.classNo === player.classNo);
    if (classBest) rivals.push(asRider(classBest, '반 1위', THEME.warn));
    const top = others.find((record) => record !== classBest);
    if (top) rivals.push(asRider(top, '1위', '#ff5cd6'));
    if (!rivals.length) return; // 기록이 없으면 봇 라이벌 그대로
    this.rivals = rivals;
    const rivalIds = new Set(rivals.map((rival) => rival.id));
    this.pool = [
      ...others.filter((record) => !rivalIds.has(record.id)).map((record) => asRider(record, `${record.classNo}반`, THEME.quiet)),
      ...this.makeBots(),
    ];
  }

  // 기록이 아직 없을 때: 목표 속도의 페이스메이커 봇
  useBotRivals() {
    const pacers = this.pool.filter((rider) => rider.pace === 1 || rider.pace === 1.2);
    this.rivals = pacers.map((rider, index) => ({ ...rider, color: index ? '#ff5cd6' : THEME.warn }));
    this.pool = this.pool.filter((rider) => !pacers.includes(rider));
  }

  // 정해진 케이던스로 달리고 가끔 부스트를 받는 가짜 기록
  makeBots() {
    const random = seededRandom(this.game.seed + 7);
    const metersPerSecond = (this.game.targetRpm / 60) * RaceSupply.METERS_PER_REVOLUTION;
    return RaceSupply.BOT_PACES.map((pace, index) => {
      const trace = [0];
      const phase = random() * 6;
      let spurts = [];
      for (let second = 1; second <= RaceSupply.RACE_SECONDS; second++) {
        if (random() < 0.07) spurts.push(RaceSupply.spurt((60 + random() * 300) * pace));
        const boost = RaceSupply.advanceSpurts(spurts, 1);
        spurts = spurts.filter((spurt) => spurt.age < spurt.duration);
        const speed = Math.min(pace, RaceSupply.CADENCE_CAP) * metersPerSecond * (1 + 0.08 * Math.sin(second / 9 + phase));
        trace.push(trace[second - 1] + speed + boost);
      }
      return { id: `bot-${index}`, label: pace === 1 ? 'PACE 100%' : pace === 1.2 ? 'PACE 120%' : `BOT ${Math.round(pace * 100)}%`,
        trace, color: THEME.quiet, pace };
    });
  }

  // 레벨은 쓰지 않는다: 낙하 속도와 줄 점수가 시간이나 학년에 따라 바뀌지 않고, 어려움은 코스(방해 줄)가 정한다
  level() { return 1; }
  usesLevel() { return false; }

  segmentAt(seconds) {
    return this.course.segments.find((segment) => seconds < segment.until) || this.course.segments[this.course.segments.length - 1];
  }

  feed(text, color = THEME.text, shake = false) {
    this.game.engine.events.push({ type: 'feed', text, color, shake });
  }

  // 보드 위를 가로지르는 큰 띠 (js/renderer.js 가 그린다). strong = 크게
  banner(title, sub, color, strong = true) {
    this.game.engine.events.push({ type: 'banner', title, sub, color, strong });
  }

  // 전체 필드(길에 안 보이는 기록 포함)에서 나의 순위
  placeNow() {
    const now = this.game.elapsed;
    return 1 + [...this.rivals, ...this.pool].filter((rider) => distanceAt(rider.trace, now) > this.distance).length;
  }

  update(deltaSeconds) {
    const game = this.game;
    super.update(deltaSeconds);
    if (game.engine.over) return;
    // 코스 구간과 방해 줄
    const index = this.course.segments.indexOf(this.segmentAt(game.elapsed));
    const segment = this.course.segments[index];
    if (index !== this.segmentIndex) {
      this.segmentIndex = index;
      this.hazardTimer = Math.min(this.hazardTimer, segment.junkSeconds);
      this.feed(`구간: ${segment.name}  ·  ${segment.junkSeconds}초마다 ${segment.rows}줄`, THEME.warn);
    }
    if (this.crash <= 0) {
      this.hazardTimer -= deltaSeconds;
      if (this.hazardTimer <= 0) {
        this.hazardTimer = segment.junkSeconds;
        game.engine.addGarbage(segment.rows);
      }
    }
    // 거리: 페달 + 부스트. 크래시 중에는 멈춘다
    const cap = ((game.targetRpm * RaceSupply.CADENCE_CAP) / 60) * deltaSeconds;
    const pedalMeters = Math.min(Math.max(0, game.revolutionsDelta), cap) * RaceSupply.METERS_PER_REVOLUTION;
    if (this.crash > 0) {
      this.crash -= deltaSeconds;
      if (this.crash <= 0) this.feed('다시 출발!', THEME.good);
    } else {
      const spent = RaceSupply.advanceSpurts(this.spurts, deltaSeconds);
      this.spurts = this.spurts.filter((spurt) => spurt.age < spurt.duration);
      this.boost = deltaSeconds > 0 ? spent / deltaSeconds : 0;
      this.distance += pedalMeters + spent;
    }
    if (deltaSeconds > 0) this.pedalSpeed += (pedalMeters / deltaSeconds - this.pedalSpeed) * Math.min(1, deltaSeconds * 3);
    while (this.trace.length <= Math.floor(game.elapsed)) this.trace.push(Math.round(this.distance * 10) / 10);
    this.checkOvertakes();
    // 순위가 바뀌면 순위 숫자가 튄다
    const place = this.placeNow();
    if (this.place !== null && place !== this.place) this.placeChange = { direction: Math.sign(this.place - place), from: this.place, at: game.elapsed };
    this.place = place;
    // 한 바퀴를 돌면: 배너, 길 전체에 빛이 한 바퀴 돌고, 출발선에서 고리가 퍼진다
    const lap = Math.floor(this.distance / RaceSupply.LAP_METERS);
    if (lap > this.lap) {
      const lapSeconds = game.elapsed - this.lapStartedAt;
      this.lap = lap;
      this.lapStartedAt = game.elapsed;
      this.lapFlashAt = game.elapsed;
      this.rings.push({ meters: lap * RaceSupply.LAP_METERS, color: '#ffffff', at: game.elapsed, big: true });
      this.banner(`LAP ${lap + 1}`, `${lap}바퀴째 기록  ${lapSeconds.toFixed(1)}초`, THEME.accent);
    }
    this.rings = this.rings.filter((ring) => game.elapsed - ring.at < 0.9);
  }

  // 라이벌이나 바로 옆 기록과 앞뒤가 바뀌면 알림 (0.5m 여유를 둬서 깜빡이지 않게. 순위 숫자와 거의 같은 순간에 뜬다)
  checkOvertakes() {
    for (const rider of [...this.rivals, ...this.nearby()]) {
      const gap = this.distance - distanceAt(rider.trace, this.game.elapsed);
      const side = gap > 0.5 ? 1 : gap < -0.5 ? -1 : 0;
      const before = this.sides.get(rider.id);
      if (side && before && side !== before) {
        const rival = this.rivals.includes(rider);
        const now = this.game.elapsed;
        // 라이벌과 자리가 바뀌면 큰 알림과 고리 (같은 라이벌은 3초에 한 번까지), 아니면 피드 한 줄
        if (!rival || now - (this.bannerAt.get(rider.id) ?? -Infinity) <= 3) {
          if (side > 0) this.feed(`${rider.label} 추월`, rival ? rider.color : THEME.accent);
          else this.feed(`${rider.label}에게 추월당함`, THEME.quiet);
        } else {
          this.bannerAt.set(rider.id, now);
          if (side > 0) this.banner(`${rider.label} 추월!`, 'OVERTAKE', rider.color);
          else this.banner(`${rider.label}에게 추월당함`, 'PASSED', THEME.danger, false);
          this.rings.push({ meters: this.distance, color: side > 0 ? rider.color : THEME.danger, at: now, big: false });
          // 순위 숫자도 배너와 같은 순간에 다시 튀게
          if (this.placeChange) this.placeChange = { ...this.placeChange, at: now };
        }
      }
      if (side) this.sides.set(rider.id, side);
    }
  }

  // 지금 거리가 나와 가장 가까운 기록 (라이벌 빼고)
  nearby(count = RaceSupply.NEARBY_COUNT) {
    const now = this.game.elapsed;
    return this.pool
      .map((rider) => ({ rider, gap: Math.abs(distanceAt(rider.trace, now) - this.distance) }))
      .sort((a, b) => a.gap - b.gap)
      .slice(0, count)
      .map(({ rider }) => rider);
  }

  onEvent(event) {
    super.onEvent(event);
    const engine = this.game.engine;
    if (event.type === 'clear') {
      const spurt = RaceSupply.spurt(event.points);
      this.spurts.push(spurt);
      this.feed(`BOOST  +${Math.round(spurt.meters)}m`, THEME.good);
    } else if (event.type === 'over' && ['blocked', 'lockout', 'garbage'].includes(event.reason)) {
      // 크래시: 끝내지 않고 아래 줄을 덜어낸 뒤 잠깐 멈춘다
      engine.over = false;
      engine.overReason = null;
      engine.piece = null;
      engine.holdUsed = false;
      const empty = () => Array.from({ length: BOARD_WIDTH }, () => null);
      engine.grid = [...Array.from({ length: RaceSupply.CRASH_ROWS }, empty), ...engine.grid.slice(0, BOARD_HEIGHT - RaceSupply.CRASH_ROWS)];
      this.crash = RaceSupply.CRASH_SECONDS;
      this.crashes++;
      this.boost = 0;
      this.spurts = [];
      this.feed(`CRASH  ·  ${RaceSupply.CRASH_SECONDS}초 정지`, THEME.danger, true);
    }
  }

  boardFrozen() { return this.crash > 0; }

  frameWarmth() {
    if (this.crash > 0) return 1;
    return clamp(1 - this.hazardTimer / 3, 0, 1) * 0.7;
  }

  statusText() {
    if (this.crash > 0) return `크래시! ${Math.ceil(this.crash)}초 뒤 다시 출발`;
    return super.statusText();
  }

  headline() { return { label: 'DISTANCE', value: Math.floor(this.distance).toLocaleString('ko-KR'), unit: 'm' }; }
  rankValue() { return Math.floor(this.distance); }

  // 기록에 남길 것: 점수 = 거리. 퍼즐 점수와 거리 기록(다른 사람의 라이벌이 된다)도 남긴다
  summaryExtras() {
    const now = this.game.elapsed;
    const field = [...this.rivals, ...this.pool];
    const place = 1 + field.filter((rider) => distanceAt(rider.trace, now) > this.distance).length;
    return {
      score: Math.floor(this.distance),
      puzzleScore: this.game.engine.score,
      distanceTrace: this.trace,
      courseId: this.course.id,
      crashes: this.crashes,
      place,
      fieldSize: field.length + 1,
    };
  }

  // 보드 둘레의 네모난 한 바퀴 길. 모든 라이더가 이 길을 따라 시계 방향으로 돈다 (한 바퀴 = LAP_METERS)
  loopRect(painter, board) {
    const offset = painter.unit * RaceSupply.LOOP_OFFSET;
    return { x: board.x - offset, y: board.y - offset, width: board.width + offset * 2, height: board.height + offset * 2 };
  }

  // 거리 → 길 위의 점. 출발선은 아래 가운데, 왼쪽으로 출발해 시계 방향으로 돈다
  pointOnLoop(loop, meters) {
    const perimeter = 2 * (loop.width + loop.height);
    let along = ((((meters % RaceSupply.LAP_METERS) + RaceSupply.LAP_METERS) % RaceSupply.LAP_METERS) / RaceSupply.LAP_METERS) * perimeter;
    const legs = [
      [loop.width / 2, (t) => [loop.x + loop.width / 2 - t, loop.y + loop.height]], // 아래 (왼쪽으로)
      [loop.height, (t) => [loop.x, loop.y + loop.height - t]],                    // 왼쪽 (위로)
      [loop.width, (t) => [loop.x + t, loop.y]],                                   // 위 (오른쪽으로)
      [loop.height, (t) => [loop.x + loop.width, loop.y + t]],                     // 오른쪽 (아래로)
      [loop.width / 2, (t) => [loop.x + loop.width - t, loop.y + loop.height]],    // 아래 (출발선까지)
    ];
    for (const [length, at] of legs) {
      if (along <= length) return at(along);
      along -= length;
    }
    return [loop.x + loop.width / 2, loop.y + loop.height];
  }

  // 길에 보여 줄 라이더: 라이벌 + 지금 나와 거리가 비슷한 기록
  shownRiders() {
    const now = this.game.elapsed;
    return [...this.rivals.map((rider) => ({ ...rider, rival: true })), ...this.nearby()]
      .map((rider) => ({ ...rider, meters: distanceAt(rider.trace, now) }));
  }

  drawBoardSurround(painter, board) {
    const { context, unit } = painter;
    const loop = this.loopRect(painter, board);
    const hazard = clamp(1 - (this.segmentAt(this.game.elapsed).junkSeconds - 4) / 8, 0, 1);
    const edgeColor = hazard > 0.6 ? THEME.danger : hazard > 0.3 ? THEME.warn : THEME.accent;
    // 길: 어두운 띠 + 양쪽 가는 선 (구간이 험할수록 붉게)
    context.lineJoin = 'miter';
    context.strokeStyle = '#243142';
    context.lineWidth = unit * 0.34;
    context.strokeRect(loop.x, loop.y, loop.width, loop.height);
    context.strokeStyle = withAlpha(edgeColor, 0.75);
    context.lineWidth = 1;
    const half = unit * 0.17;
    context.strokeRect(loop.x - half, loop.y - half, loop.width + half * 2, loop.height + half * 2);
    context.strokeRect(loop.x + half, loop.y + half, loop.width - half * 2, loop.height - half * 2);
    // 출발선 (체크무늬)
    const [startX, startY] = this.pointOnLoop(loop, 0);
    const square = unit * 0.17;
    for (let row = -1; row < 1; row++) {
      for (let column = -1; column < 1; column++) {
        context.fillStyle = (row + column) % 2 ? '#ffffff' : '#000000';
        context.fillRect(startX + column * square, startY + row * square, square, square);
      }
    }
    const dot = (meters, radius, fill, ring = null) => {
      const [x, y] = this.pointOnLoop(loop, meters);
      context.beginPath();
      context.arc(x, y, radius, 0, Math.PI * 2);
      context.fillStyle = fill;
      context.fill();
      if (ring) {
        context.strokeStyle = ring;
        context.lineWidth = 2;
        context.stroke();
      }
    };
    const now = this.game.elapsed;
    // 한 바퀴 연출: 길 전체가 번쩍이고, 빛이 출발선에서 한 바퀴 돈다
    const lapAge = this.lapFlashAt === null ? Infinity : now - this.lapFlashAt;
    if (lapAge < 1.2) {
      context.strokeStyle = withAlpha(THEME.accent, 0.8 * (1 - lapAge / 1.2));
      context.lineWidth = unit * 0.34;
      context.strokeRect(loop.x, loop.y, loop.width, loop.height);
      const head = Math.min(1, lapAge / 0.8);
      for (let i = 0; i < 28; i++) {
        const fraction = head - i * 0.012;
        if (fraction < 0) break;
        context.globalAlpha = (1 - i / 28) * (1 - Math.max(0, lapAge - 0.8) / 0.4);
        dot(this.lap * RaceSupply.LAP_METERS + fraction * RaceSupply.LAP_METERS, unit * (0.2 - i * 0.005), '#ffffff');
      }
      context.globalAlpha = 1;
    }
    const riders = this.shownRiders();
    for (const rider of riders.filter((item) => !item.rival)) dot(rider.meters, unit * 0.16, 'rgba(190,200,212,0.7)');
    for (const rider of riders.filter((item) => item.rival)) dot(rider.meters, unit * 0.22, rider.color, '#0b1016');
    // 부스트 중이면 내 점 뒤에 >>> 표시 (진행 방향을 가리키고, 앞으로 흐른다. 세기만큼 진하다)
    if (this.boost > 0.3 && this.crash <= 0) {
      const metersPerPixel = RaceSupply.LAP_METERS / (2 * (loop.width + loop.height));
      const strength = clamp(this.boost / 40, 0.35, 1);
      const flow = (painter.time * 2.5) % 1;
      const size = unit * 0.26;
      context.strokeStyle = THEME.good;
      context.lineWidth = Math.max(2, unit * 0.09);
      context.lineCap = 'round';
      context.lineJoin = 'round';
      for (let i = 0; i < 3; i++) {
        const back = (unit * (0.5 + (i + 1 - flow) * 0.45)) * metersPerPixel;
        const meters = this.distance - back;
        if (meters < 0) continue;
        const [x, y] = this.pointOnLoop(loop, meters);
        const [aheadX, aheadY] = this.pointOnLoop(loop, meters + metersPerPixel * 4);
        context.globalAlpha = strength * (1 - (i + 1 - flow) / 3.4);
        context.save();
        context.translate(x, y);
        context.rotate(Math.atan2(aheadY - y, aheadX - x));
        context.beginPath();
        context.moveTo(-size * 0.6, -size);
        context.lineTo(size * 0.4, 0);
        context.lineTo(-size * 0.6, size);
        context.stroke();
        context.restore();
      }
      context.globalAlpha = 1;
    }
    // 퍼지는 고리 (추월, 한 바퀴). 보드 안으로는 번지지 않게 잘라 낸다
    context.save();
    context.beginPath();
    context.rect(loop.x - unit * 4, loop.y - unit * 4, loop.width + unit * 8, loop.height + unit * 8);
    context.rect(board.x, board.y, board.width, board.height);
    context.clip('evenodd');
    for (const ring of this.rings) {
      const age = (now - ring.at) / 0.9;
      const [x, y] = this.pointOnLoop(loop, ring.meters);
      context.strokeStyle = withAlpha(ring.color === '#ffffff' ? '#ffffff' : ring.color, 1 - age);
      context.lineWidth = ring.big ? 4 : 3;
      context.beginPath();
      context.arc(x, y, unit * (0.3 + age * (ring.big ? 2.6 : 1.6)), 0, Math.PI * 2);
      context.stroke();
    }
    context.restore();
    // 나: 순위가 오르면 잠깐 커진다
    const changeAge = this.placeChange ? now - this.placeChange.at : Infinity;
    const pulse = changeAge < 0.5 && this.placeChange.direction > 0 ? 1 + 0.5 * (1 - changeAge / 0.5) : 1;
    context.shadowColor = THEME.accent;
    context.shadowBlur = unit * 0.5 * pulse;
    dot(this.distance, unit * 0.27 * pulse, this.crash > 0 ? THEME.danger : THEME.accent, '#ffffff');
    context.shadowBlur = 0;
  }

  // 오른쪽 패널: 코스, 라이벌, 블록 공급, 속도
  drawPanel(painter, rect) {
    const { context, unit } = painter;
    const left = rect.x + unit * 0.5;
    const innerWidth = rect.width - unit;
    const right = left + innerWidth;
    const now = this.game.elapsed;
    let cursorY = painter.panel(rect, 'RACE');
    const frameSeconds = this.lastPanelTime === null ? 0 : Math.max(0, painter.time - this.lastPanelTime);
    this.lastPanelTime = painter.time;
    // 순위: 크게. 바뀌면 숫자가 튀고 오르면 라임, 내리면 빨강으로 번쩍인다
    const place = this.place ?? this.placeNow();
    const fieldSize = this.rivals.length + this.pool.length + 1;
    const change = this.placeChange;
    const changeAge = change ? now - change.at : Infinity;
    const changeColor = change && change.direction > 0 ? THEME.good : THEME.danger;
    const placeColor = changeAge < 1 ? changeColor : THEME.text;
    const pop = changeAge < 0.6 ? 1 + 0.45 * Math.exp(-changeAge * 6) * Math.cos(changeAge * 14) : 1;
    painter.label('PLACE', left, cursorY + unit * 0.35);
    context.save();
    context.translate(left + unit * 0.9, cursorY + unit * 2.45);
    context.scale(pop, pop);
    painter.text(`${place}`, 0, 0, { size: 2.3, display: true, align: 'center', color: placeColor, glow: changeAge < 1 ? changeColor : null });
    context.restore();
    const suffix = place % 100 >= 11 && place % 100 <= 13 ? 'TH' : ['TH', 'ST', 'ND', 'RD'][place % 10] || 'TH';
    painter.text(suffix, left + unit * 1.95, cursorY + unit * 1.6, { size: 0.6, display: true, color: placeColor });
    painter.label(`/ ${fieldSize}`, left + unit * 1.95, cursorY + unit * 2.4, { size: 0.45 });
    if (changeAge < 2.5) {
      context.globalAlpha = Math.min(1, (2.5 - changeAge) / 0.5);
      painter.text(change.direction > 0 ? '▲' : '▼', right - unit * 1.9, cursorY + unit * 2.1, { size: 0.7, hud: true, color: changeColor });
      painter.text(`${change.from} → ${place}`, right, cursorY + unit * 2.1, { size: 0.5, hud: true, weight: 700, align: 'right', color: changeColor });
      context.globalAlpha = 1;
    }
    cursorY += unit * 2.9;

    context.fillStyle = 'rgba(255,255,255,0.07)';
    context.fillRect(left, cursorY, innerWidth, 1);
    cursorY += unit * 0.6;
    painter.label(`COURSE · ${this.course.name}`, left, cursorY);
    cursorY += unit * 0.15;
    const segment = this.segmentAt(now);
    painter.text(segment.name, left, cursorY + unit * 0.55, { size: 0.62, weight: 700 });
    painter.label(`${segment.junkSeconds}s × ${segment.rows}`, right, cursorY + unit * 0.5, { align: 'right', color: THEME.warn });
    cursorY += unit * 0.95;
    // 코스 시간표: 구간마다 험한 정도로 색칠, 지금 위치 표시
    let start = 0;
    for (const part of this.course.segments) {
      const x = left + (start / RaceSupply.RACE_SECONDS) * innerWidth;
      const width = ((part.until - start) / RaceSupply.RACE_SECONDS) * innerWidth;
      const hazard = clamp(1 - (part.junkSeconds - 4) / 8, 0, 1) * (part.rows > 1 ? 1.2 : 1);
      context.fillStyle = hazard > 0.6 ? withAlpha(THEME.danger, 0.7) : hazard > 0.3 ? withAlpha(THEME.warn, 0.6) : withAlpha(THEME.accent, 0.4);
      context.fillRect(x + 1, cursorY, width - 2, unit * 0.22);
      start = part.until;
    }
    const nowX = left + Math.min(1, now / RaceSupply.RACE_SECONDS) * innerWidth;
    context.fillStyle = THEME.text;
    context.fillRect(nowX - 1, cursorY - 4, 2, unit * 0.22 + 8);
    cursorY += unit * 0.75;
    const urgent = this.hazardTimer < 3;
    painter.label('NEXT HAZARD', left, cursorY, { color: urgent ? THEME.danger : THEME.quiet });
    painter.label(`${Math.max(0, Math.ceil(this.hazardTimer))}s`, right, cursorY, { align: 'right', color: urgent ? THEME.danger : THEME.text });
    painter.bar({ x: left, y: cursorY + unit * 0.2, width: innerWidth, height: unit * 0.12 }, this.hazardTimer / segment.junkSeconds,
      urgent ? THEME.danger : THEME.quiet);
    cursorY += unit * 0.9;

    // 순위: 길 위 라이더의 순서와 바퀴 (거리 숫자 대신 순서만). 색 표시가 길 위 점의 범례가 된다
    context.fillStyle = 'rgba(255,255,255,0.07)';
    context.fillRect(left, cursorY, innerWidth, 1);
    cursorY += unit * 0.65;
    const lap = Math.floor(this.distance / RaceSupply.LAP_METERS) + 1;
    painter.label('STANDINGS', left, cursorY);
    painter.label(`LAP ${lap}`, right, cursorY, { align: 'right', color: THEME.accent });
    // 순위는 길에 안 보이는 기록까지 포함한 전체 필드 기준
    const everyone = [...this.rivals, ...this.pool].map((rider) => distanceAt(rider.trace, now)).concat(this.distance);
    const placeOf = (meters) => 1 + everyone.filter((other) => other > meters).length;
    // 표에는 라이벌 + 나 + 가장 가까운 기록 3개만 (길 위에는 더 많이 보인다)
    const shown = this.shownRiders();
    const rows = [...shown.filter((rider) => rider.rival), ...shown.filter((rider) => !rider.rival).slice(0, 3),
      { id: 'me', label: 'YOU', color: THEME.accent, meters: this.distance, me: true }]
      .sort((first, second) => second.meters - first.meters);
    const listTop = cursorY + unit * 0.2;
    const ids = new Set(rows.map((row) => row.id));
    for (const id of this.rowY.keys()) if (!ids.has(id)) this.rowY.delete(id);
    rows.forEach((row, index) => {
      const target = listTop + (index + 1) * unit * 0.6;
      const current = this.rowY.get(row.id) ?? target;
      const y = current + (target - current) * Math.min(1, frameSeconds * 9);
      this.rowY.set(row.id, y);
      const cursorY = y;
      const color = row.me ? THEME.accent : row.rival ? row.color : 'rgba(190,200,212,0.7)';
      if (row.me) {
        context.fillStyle = changeAge < 1 ? withAlpha(changeColor, 0.35 * (1 - changeAge) + 0.14) : withAlpha(THEME.accent, 0.14);
        context.fillRect(left - unit * 0.15, cursorY - unit * 0.45, innerWidth + unit * 0.3, unit * 0.6);
      }
      painter.text(`${placeOf(row.meters)}`, left, cursorY, { size: 0.42, hud: true, weight: 700, color: THEME.quiet });
      context.beginPath();
      context.arc(left + unit * 0.72, cursorY - unit * 0.14, unit * (row.me ? 0.15 : row.rival ? 0.13 : 0.1), 0, Math.PI * 2);
      context.fillStyle = color;
      context.fill();
      painter.text(row.label, left + unit * 1.05, cursorY, { size: 0.42, hud: true, weight: row.me || row.rival ? 700 : 600,
        color: row.me ? THEME.text : row.rival ? row.color : THEME.quiet });
      painter.label(`L${Math.floor(row.meters / RaceSupply.LAP_METERS) + 1}`, right, cursorY, { align: 'right', size: 0.36 });
    });
    cursorY = listTop + rows.length * unit * 0.6 + unit * 0.55;

    // 블록 공급
    context.fillStyle = 'rgba(255,255,255,0.07)';
    context.fillRect(left, cursorY, innerWidth, 1);
    cursorY += unit * 0.7;
    const full = this.stock >= PieceSupply.STOCK_CAP;
    painter.label('READY', left, cursorY);
    painter.text(`${this.stock}`, right - unit * 0.9, cursorY + unit * 0.1, { size: 0.8, display: true, align: 'right', color: this.stock ? THEME.good : THEME.danger });
    painter.label(`/ ${PieceSupply.STOCK_CAP}`, right, cursorY, { align: 'right' });
    painter.bar({ x: left, y: cursorY + unit * 0.3, width: innerWidth, height: unit * 0.14 }, full ? 1 : this.progress, full ? THEME.quiet : THEME.warn);
    cursorY += unit * 1.2;

    // 속도: RPM 게이지 + 부스트
    painter.gauge({ x: left, y: cursorY, width: innerWidth, height: unit * 0.36 }, this.game.rpm, this.game.targetRpm);
    cursorY += unit * 1.95;
    const speed = this.crash > 0 ? 0 : this.pedalSpeed + this.boost;
    painter.label('SPEED', left, cursorY);
    painter.text(`${speed.toFixed(1)}`, right - unit * 1.1, cursorY + unit * 0.1, { size: 0.8, display: true, align: 'right' });
    painter.label('m/s', right, cursorY, { align: 'right' });
    cursorY += unit * 0.35;
    painter.bar({ x: left, y: cursorY, width: innerWidth, height: unit * 0.14 }, this.boost / 80, THEME.good);
    painter.label(this.boost > 0.3 ? `BOOST +${this.boost.toFixed(1)}` : 'BOOST', left, cursorY + unit * 0.55,
      { size: 0.34, color: this.boost > 0.3 ? THEME.good : THEME.quiet });
  }
}

RaceSupply.id = 'v3r';
RaceSupply.title = 'V3r 레이스';
RaceSupply.howTo = ['3분 동안 멀리 가세요. 페달을 밟으면 앞으로 가고, 줄을 지우면 부스트!', '꼭대기까지 쌓이면 크래시로 잠깐 멈춰요.'];
// 이번 주 코스: 모두 같은 블록 순서와 방해 줄을 받는다
RaceSupply.courseSeed = () => weekStart();
RaceSupply.RACE_SECONDS = 180;
RaceSupply.METERS_PER_REVOLUTION = 5;   // 목표 60 RPM 이면 3분에 페달로만 약 900m
RaceSupply.CADENCE_CAP = 1.3;           // 목표 RPM 의 이 배까지만 거리로 센다 (너무 빨리 돌리지 않게)
// 부스트: 줄을 지우면 점수만큼의 거리를 짧고 세게 달린다. 처음에 가장 빠르고 끝까지 고르게 느려진다.
// 길이 = 1초 + 거리/60m, 최대 BOOST_MAX_SECONDS. 싱글(25m)은 약 1.4초, 큰 줄은 3초에 몰아서 (그만큼 빠르게)
RaceSupply.BOOST_METERS_PER_POINT = 0.25; // 싱글 100점 = +25m, 더블 +75m, 트리플 +125m, 쿼드 +200m (레벨 없음)
RaceSupply.BOOST_MAX_SECONDS = 3;
RaceSupply.spurt = (points) => {
  const meters = points * RaceSupply.BOOST_METERS_PER_POINT;
  return { meters, duration: Math.min(RaceSupply.BOOST_MAX_SECONDS, 1 + meters / 60), age: 0 };
};
// dt 동안 부스트로 가는 거리. 속도가 직선으로 줄어드니 지나간 몫 = 1 - (1 - 나이/길이)²
RaceSupply.advanceSpurts = (spurts, dt) => {
  const done = (spurt) => 1 - (1 - Math.min(1, spurt.age / spurt.duration)) ** 2;
  let meters = 0;
  for (const spurt of spurts) {
    const before = done(spurt);
    spurt.age += dt;
    meters += (done(spurt) - before) * spurt.meters;
  }
  return meters;
};
RaceSupply.CRASH_ROWS = 10;             // 크래시 때 덜어내는 아래 줄 수
RaceSupply.CRASH_SECONDS = 3;
RaceSupply.LAP_METERS = 800;            // 보드 둘레 길 한 바퀴 (페달만으로 3분에 1바퀴 남짓)
RaceSupply.LOOP_OFFSET = 0.42;          // 보드 가장자리에서 길까지 (칸)
RaceSupply.NEARBY_COUNT = 6;            // 길에 함께 보여 줄 비슷한 거리의 기록 수
RaceSupply.BOT_PACES = [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3];
