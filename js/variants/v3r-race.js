// V3r 레이스: V3c 블록 컨베이어 규칙 위에 3분 거리 경주를 얹는다 (기록과 겨루는 비동기 대전).
// - 페달 바퀴만큼 앞으로 간다 (목표 RPM 의 130% 까지만 센다).
// - 줄을 지우면 그 줄이 주는 점수에 비례해 속도가 붙었다가 줄어든다 (부스트).
// - 꼭대기까지 쌓이면 끝나지 않고 크래시: 아래 줄을 덜어내고 몇 초 멈춘 뒤 다시 달린다.
// - 방해 줄은 코스의 위험이다. 코스는 구간마다 방해 줄 간격과 줄 수가 다르다. 한 주 동안 모두 같은 코스(같은 시드)를 달린다.
// - 상대 9명: 이 학생의 최근 레이스로 실력(예상 거리)을 정하고, 예상대로 달리면 상위 20% (10명 중 2위)에 들도록 자리마다
//   목표 거리를 정한다. 같은 학년·같은 코스의 다른 학생 기록이 목표에 맞으면 그 기록이, 없으면 시뮬레이션 선수가 달린다
//   (아직 기록이 거의 없어 지금은 대부분 시뮬레이션). 그중 둘이 라이벌: 바로 앞(TARGET)과 바로 뒤(CHASER).
// - 출발 전에 출발 그리드 소개, 끝나면 최종 순위 화면 (main 이 drawIntro / drawFinish 를 부른다).
// 결승선은 없다. 3분 동안 간 거리가 점수다.
import { clamp } from './base.js';
import { ConveyorSupply } from './v3c-conveyor.js';
import { PieceSupply } from './v3-supply.js';
import { THEME, FONTS, LOOK, withAlpha } from '../draw.js';
import { BOARD_WIDTH, BOARD_HEIGHT } from '../engine.js';
import { weekStart, gradeLabel } from '../storage.js';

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

function shuffled(list, random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const easeOut = (progress) => 1 - (1 - clamp(progress, 0, 1)) ** 3;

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
    this.player = null;         // main 이 loadField 로 알려 준다
    this.records = [];          // 상대로 쓸 수 있는 다른 학생의 기록 (loadField)
    this.expected = RaceSupply.baselineDistance(game.targetRpm); // 이 학생의 예상 거리 (실력)
    this.skillRaces = 0;        // 예상 거리를 정한 지난 레이스 수 (0 = 첫 레이스, 기준값)
    this.fieldSeed = (Date.now() % 2147483646) + 1; // 상대는 판마다 새로 뽑는다 (코스는 한 주 동안 같다)
    this.rivals = [];           // { id, label, classTag, role, expected, trace, color }
    this.pool = [];             // 라이벌이 아닌 나머지 선수
    this.makeField();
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

  // main 이 판을 시작할 때 부른다: 이 학생의 최근 레이스로 실력을 정하고, 같은 학년·같은 코스(이번 주)의
  // 다른 학생 기록(학생마다 최고 기록)을 후보로 모아 상대를 다시 만든다
  loadField(player, games) {
    this.player = player;
    const skill = RaceSupply.expectedDistance(player, games, this.game.targetRpm);
    this.expected = skill.meters;
    this.skillRaces = skill.races;
    const bestByStudent = new Map();
    for (const record of games) {
      if (record.variantId !== RaceSupply.id || record.seed !== this.game.seed || record.grade !== player.grade
        || record.endReason !== 'time' || !Array.isArray(record.distanceTrace)) continue;
      if (record.classNo === player.classNo && record.studentNo === player.studentNo) continue;
      const key = `${record.classNo}-${record.studentNo}`;
      if (!bestByStudent.has(key) || bestByStudent.get(key).score < record.score) bestByStudent.set(key, record);
    }
    this.records = [...bestByStudent.values()];
    this.makeField();
  }

  playerTag() {
    return this.player ? `${gradeLabel(this.player.grade)} ${this.player.classNo}반 ${this.player.studentNo}번` : '';
  }

  // 자리마다 목표 최종 거리 = 예상 거리 × FIELD_SPREAD. 예상대로 달리면 한 명 뒤인 2위 (상위 20%).
  // 목표에 충분히 가까운(RECORD_TOLERANCE 안) 실제 기록이 있으면 그 기록이 그 자리를 달리고, 없으면 시뮬레이션 선수가 채운다.
  // 지금은 기록이 거의 없어 대부분 시뮬레이션이다
  makeField() {
    const random = seededRandom(this.fieldSeed);
    const names = shuffled(RaceSupply.RIDER_NAMES, random);
    const grade = this.player ? gradeLabel(this.player.grade) : null;
    const unused = [...(this.records || [])];
    const riders = RaceSupply.FIELD_SPREAD.map((ratio, index) => {
      const goal = this.expected * ratio;
      const match = unused
        .map((record) => ({ record, miss: Math.abs(record.score - goal) }))
        .filter(({ miss }) => miss <= this.expected * RaceSupply.RECORD_TOLERANCE)
        .sort((first, second) => first.miss - second.miss)[0];
      if (match) {
        const { record } = match;
        unused.splice(unused.indexOf(record), 1);
        return {
          id: record.id,
          label: `${record.classNo}반 ${record.studentNo}번`,
          classTag: `${gradeLabel(record.grade)} · 이번 주 기록`,
          expected: Math.round(record.score / 10) * 10,
          trace: record.distanceTrace,
          color: THEME.quiet,
          real: true,
        };
      }
      const finalMeters = goal * (1 + (random() - 0.5) * 0.02);
      const classNo = 1 + Math.floor(random() * 8);
      return {
        id: `rider-${index}`,
        label: names[index % names.length],
        classTag: grade ? `${grade} ${classNo}반` : `${classNo}반`,
        expected: Math.round((finalMeters * (0.97 + random() * 0.06)) / 10) * 10, // 소개 화면의 평균 기록 (조금 흔든다)
        trace: this.makeTrace(finalMeters, random),
        color: THEME.quiet,
      };
    });
    this.rivals = riders.slice(0, 2).map((rider, index) => ({ ...rider, color: index ? '#ff5cd6' : THEME.warn, role: index ? '뒤 라이벌' : '앞 라이벌' }));
    this.pool = riders.slice(2);
  }

  // 사람처럼 달린 기록을 만들고 최종 거리에 맞춘다: 선수마다 케이던스, 초반/후반 강세가 다르고,
  // 13~14초에 쿼드 하나 꼴로 부스트를 받으며, 가끔 크래시로 멈춘다 (그래서 레이스 중에 자리가 바뀐다)
  makeTrace(finalMeters, random) {
    const metersPerSecond = (this.game.targetRpm / 60) * RaceSupply.METERS_PER_REVOLUTION;
    const cadence = Math.min(RaceSupply.CADENCE_CAP, 0.85 + random() * 0.35);
    const slope = (random() - 0.5) * 0.5; // + 면 뒤로 갈수록 빨라진다
    const phase = random() * 6;
    const crashAt = random() < 0.3 ? 30 + random() * 140 : -Infinity;
    const trace = [0];
    let spurts = [];
    let chain = 0; // 이어진 쿼드 수: 둘째부터 백투백 (×1.5)
    for (let second = 1; second <= RaceSupply.RACE_SECONDS; second++) {
      if (second > crashAt && second <= crashAt + RaceSupply.CRASH_SECONDS) {
        spurts = [];
        chain = 0;
        trace.push(trace[second - 1]);
        continue;
      }
      if (random() < 1 / RaceSupply.EXPECTED_QUAD_SECONDS) {
        spurts.push(RaceSupply.spurt((chain ? 800 * 1.5 : 800) * (0.85 + random() * 0.3)));
        chain++;
      }
      const boost = RaceSupply.advanceSpurts(spurts, 1);
      spurts = spurts.filter((spurt) => spurt.age < spurt.duration);
      const form = (1 + slope * (second / RaceSupply.RACE_SECONDS - 0.5)) * (1 + 0.08 * Math.sin(second / 9 + phase));
      trace.push(trace[second - 1] + cadence * metersPerSecond * form + boost);
    }
    const scale = finalMeters / trace[trace.length - 1];
    return trace.map((meters) => Math.round(meters * scale * 10) / 10);
  }

  // 나를 포함한 모든 선수, 거리 순
  standings(seconds = this.game.elapsed) {
    return [...this.rivals.map((rider) => ({ ...rider, rival: true })), ...this.pool]
      .map((rider) => ({ ...rider, meters: distanceAt(rider.trace, seconds) }))
      .concat({ id: 'me', label: '나', classTag: this.playerTag(), color: THEME.accent, meters: this.distance, me: true })
      .sort((first, second) => second.meters - first.meters);
  }

  // 레벨은 쓰지 않는다: 낙하 속도와 줄 점수가 시간이나 학년에 따라 바뀌지 않고, 어려움은 코스(방해 줄)가 정한다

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
      this.rings.push({ meters: lap * RaceSupply.LAP_METERS, color: THEME.strong, at: game.elapsed, big: true });
      this.banner(`${lap + 1}바퀴째!`, `${lap}바퀴째 기록  ${lapSeconds.toFixed(1)}초`, THEME.accent);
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
          if (side > 0) this.banner(`${rider.label} 추월!`, `지금 ${this.placeNow()}위`, rider.color);
          else this.banner(`${rider.label}에게 추월당함`, `지금 ${this.placeNow()}위`, THEME.danger, false);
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
    if (event.type === 'clear' || event.type === 'tspin') {
      // 보너스(T-스핀, 백투백, 콤보)가 붙은 점수 그대로 부스트가 된다. 줄을 못 지운 T-스핀도 작은 부스트
      const spurt = RaceSupply.spurt(event.points);
      this.spurts.push(spurt);
      this.feed(`부스트  +${Math.round(spurt.meters)}m`, THEME.good);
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
      engine.combo = -1;         // 크래시는 콤보와 백투백 사슬을 끊는다
      engine.backToBack = false;
      this.boost = 0;
      this.spurts = [];
      this.feed(`크래시!  ·  ${RaceSupply.CRASH_SECONDS}초 정지`, THEME.danger, true);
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

  headline() { return { label: '간 거리', value: Math.floor(this.distance).toLocaleString('ko-KR'), unit: 'm' }; }
  rankValue() { return Math.floor(this.distance); }

  // 기록에 남길 것: 점수 = 거리. 퍼즐 점수와 거리 기록(다른 사람의 라이벌이 된다)도 남긴다
  summaryExtras() {
    const field = this.standings();
    return {
      score: Math.floor(this.distance),
      puzzleScore: this.game.engine.score,
      distanceTrace: this.trace,
      courseId: this.course.id,
      crashes: this.crashes,
      place: field.findIndex((rider) => rider.me) + 1,
      fieldSize: field.length,
      expectedDistance: Math.round(this.expected),
    };
  }

  // ---------- 출발 그리드 소개 (main 이 카운트다운 전에 보여 준다. t = 시작부터 초) ----------
  introSeconds() { return RaceSupply.INTRO_SECONDS; }

  drawIntro(painter, screen, t) {
    const { context, unit } = painter;
    context.fillStyle = withAlpha(THEME.background, 0.9 * easeOut(t / 0.3));
    context.fillRect(screen.x, screen.y, screen.width, screen.height);
    // 그리드 순서 = 평균 기록 순 (나도 내 예상 거리로 끼운다)
    const me = { id: 'me', label: '나', classTag: this.playerTag(), expected: Math.round(this.expected / 10) * 10, me: true };
    const grid = [...this.rivals.map((rider) => ({ ...rider, rival: true })), ...this.pool, me].sort((a, b) => b.expected - a.expected);
    const width = Math.min(screen.width - unit * 2, unit * 28);
    const left = screen.x + (screen.width - width) / 2;
    const gap = unit * 0.7;
    const columnWidth = (width - gap) / 2;
    const cardHeight = unit * 1.3;
    const rowStep = unit * 1.6;
    const gridHeight = Math.ceil(grid.length / 2) * rowStep + rowStep / 2;
    let y = screen.y + (screen.height - (unit * 3.2 + gridHeight + unit * 3.6)) / 2;

    // 머리: 코스 이름, 시간·인원, 구간 띠
    const head = easeOut(t / 0.4);
    const slide = (1 - head) * -unit * 3;
    context.globalAlpha = head;
    painter.label('출발 순서', left + slide, y + unit * 0.4, { color: THEME.accent, size: 0.45 });
    painter.text(this.course.name, left + slide, y + unit * 1.55, { size: 1.1, display: true });
    painter.label(`${Math.round(RaceSupply.RACE_SECONDS / 60)}분  ·  ${grid.length}명`, left + width, y + unit * 1.5, { align: 'right', size: 0.45 });
    let start = 0;
    for (const part of this.course.segments) {
      const x = left + (start / RaceSupply.RACE_SECONDS) * width * head;
      const partWidth = ((part.until - start) / RaceSupply.RACE_SECONDS) * width * head;
      context.fillStyle = this.segmentColor(part);
      context.fillRect(x + 1, y + unit * 2.05, partWidth - 2, unit * 0.18);
      start = part.until;
    }
    context.globalAlpha = 1;
    y += unit * 3.2;

    // 출발 그리드: 두 줄로 엇갈려 한 명씩 미끄러져 들어온다
    const cardAt = (index) => RaceSupply.INTRO_HEAD + index * RaceSupply.INTRO_STEP;
    grid.forEach((rider, index) => {
      const age = t - cardAt(index);
      if (age <= 0) return;
      const enter = easeOut(age / 0.35);
      const column = index % 2;
      const x = left + column * (columnWidth + gap) + (1 - enter) * unit * 5;
      const cardY = y + Math.floor(index / 2) * rowStep + (column * rowStep) / 2;
      const color = rider.me ? THEME.accent : rider.rival ? rider.color : withAlpha(THEME.crowd, 0.5);
      context.globalAlpha = enter;
      painter.chamfer(x, cardY, columnWidth, cardHeight, unit * 0.35, rider.me ? withAlpha(THEME.accent, 0.16) : THEME.panel,
        rider.me || rider.rival ? color : THEME.panelEdge, rider.me || rider.rival ? 1.5 : 1);
      // 블록 장난감: 바깥 테두리는 늘 남색이라 라이벌·나의 색은 안쪽 고리로
      if (LOOK.shape === 'round' && (rider.me || rider.rival)) painter.roundRect(x + 4, cardY + 4, columnWidth - 8, cardHeight - 8, unit * 0.3, null, color, 2.5);
      if (rider.me && age < 0.6) {
        context.globalAlpha = 1 - age / 0.6;
        painter.chamfer(x - 3, cardY - 3, columnWidth + 6, cardHeight + 6, unit * 0.4, null, THEME.strong, 2);
        context.globalAlpha = enter;
      }
      const middle = cardY + cardHeight / 2;
      painter.text(`${index + 1}`, x + unit * 0.4, middle + unit * 0.22, { size: 0.62, display: true, color: rider.me ? THEME.accent : THEME.quiet });
      context.fillStyle = color;
      context.fillRect(x + unit * 1.75, cardY + unit * 0.25, 3, cardHeight - unit * 0.5);
      painter.text(rider.label, x + unit * 2.05, middle - unit * 0.02, { size: 0.55, weight: 700, hud: true, color: rider.rival ? rider.color : THEME.text });
      painter.label(rider.classTag, x + unit * 2.05, middle + unit * 0.45, { size: 0.32 });
      const right = x + columnWidth - unit * 0.4;
      painter.label(rider.me ? (this.skillRaces ? '내 평균' : '첫 레이스') : rider.role || (rider.real ? '최고 기록' : '평균'), right, middle - unit * 0.12,
        { align: 'right', size: 0.32, color: rider.me || rider.rival ? color : THEME.quiet });
      painter.text(`${rider.expected.toLocaleString('ko-KR')}m`, right, middle + unit * 0.42, { size: 0.45, hud: true, weight: 700, align: 'right' });
    });
    context.globalAlpha = 1;
    y += gridHeight + unit * 0.4;

    // 라이벌 소개
    const matchAge = t - (cardAt(grid.length) + 0.2);
    if (matchAge > 0) {
      const enter = easeOut(matchAge / 0.4);
      context.globalAlpha = enter;
      const line = (rider, note, lineY) => {
        const x = left + (1 - enter) * unit * 4;
        painter.slant(x + unit * 0.3, lineY - unit * 0.62, unit * 3.2, unit * 0.85, withAlpha(rider.color, 0.92), 0.25);
        painter.text(rider.role, x + unit * 0.65, lineY - unit * 0.05, { size: 0.42, display: true, color: '#06090d' });
        painter.text(rider.label, x + unit * 4.0, lineY, { size: 0.62, weight: 700, hud: true, color: rider.color });
        painter.label(note, left + width, lineY - unit * 0.05, { align: 'right', size: 0.38, color: THEME.text });
      };
      const [target, chaser] = this.rivals;
      line(target, '앞에서 달리는 라이벌 · 넘으면 1위', y + unit * 0.8);
      line(chaser, '바로 뒤를 쫓는 라이벌 · 따라잡히지 마세요', y + unit * 1.9);
      context.globalAlpha = 1;
    }
    const barY = y + unit * 2.8;
    painter.bar({ x: left, y: barY, width, height: LOOK.shape === 'round' ? unit * 0.3 : 3 }, t / RaceSupply.INTRO_SECONDS, THEME.accent);
    painter.label('Enter · 건너뛰기', left + width, barY + unit * 0.65, { align: 'right', size: 0.34 });
  }

  // ---------- 최종 순위 (main 이 판이 끝난 뒤 결과 화면 전에 보여 준다) ----------
  finishSeconds() { return RaceSupply.FINISH_SECONDS; }

  drawFinish(painter, screen, t) {
    const { context, unit } = painter;
    const flagEnd = RaceSupply.FINISH_FLAG_SECONDS;
    const centerX = screen.x + screen.width / 2;
    context.fillStyle = withAlpha(THEME.background, 0.9 * easeOut(t / 0.4));
    context.fillRect(screen.x, screen.y, screen.width, screen.height);

    // FINISH: 위아래로 체크무늬 띠가 흐르고 글자가 내려앉는다
    if (t < flagEnd + 0.3) {
      const enter = easeOut(t / 0.3);
      context.globalAlpha = enter * (1 - clamp((t - flagEnd) / 0.3, 0, 1));
      const middleY = screen.y + screen.height / 2;
      const square = unit * 0.5;
      const shift = (t * unit * 6) % (square * 2);
      for (const [bandY, direction] of [[middleY - unit * 3, 1], [middleY + unit * 2, -1]]) {
        for (let column = -2; column * square < screen.width + square * 2; column++) {
          for (let row = 0; row < 2; row++) {
            context.fillStyle = (column + row) % 2 ? '#ffffff' : '#000000';
            context.fillRect(screen.x + column * square + direction * shift, bandY + row * square, square, square);
          }
        }
      }
      painter.text('완주!', centerX, middleY + unit * 1.0, { size: 3.2 * (1.3 - 0.3 * enter), display: true, align: 'center', glow: THEME.accent });
      context.globalAlpha = 1;
      if (t < flagEnd) return;
    }

    const rows = this.standings(RaceSupply.RACE_SECONDS);
    const count = rows.length;
    const myPlace = rows.findIndex((row) => row.me) + 1;
    const topPlaces = Math.ceil(count * 0.2);
    const width = Math.min(screen.width - unit * 2, unit * 24);
    const left = centerX - width / 2;
    const right = left + width;
    const rowHeight = unit * 0.95;
    let y = screen.y + (screen.height - (unit * 2.6 + count * rowHeight + unit * 2.4)) / 2;
    // 꼴찌부터 1위까지 한 줄씩
    const revealAt = (index) => flagEnd + 0.2 + (count - 1 - index) * RaceSupply.FINISH_STEP;

    context.globalAlpha = easeOut((t - flagEnd) / 0.4);
    painter.label(`결과  ·  ${this.course.name}`, left, y + unit * 0.4, { color: THEME.accent, size: 0.45 });
    painter.text('최종 순위', left, y + unit * 1.6, { size: 1.0, display: true });
    // 내 순위: 내 줄이 나오는 순간 튄다
    const meAge = t - revealAt(myPlace - 1);
    if (meAge > 0) {
      const pop = meAge < 0.6 ? 1 + 0.5 * Math.exp(-meAge * 6) * Math.cos(meAge * 14) : 1;
      const color = myPlace === 1 ? THEME.warn : myPlace <= topPlaces ? THEME.good : THEME.accent;
      context.save();
      context.translate(right - unit * 2.2, y + unit * 1.7);
      context.scale(pop, pop);
      painter.text(`${myPlace}`, 0, 0, { size: 2.0, display: true, align: 'right', color, glow: color });
      context.restore();
      painter.text('위', right - unit * 2.05, y + unit * 0.95, { size: 0.6, weight: 900, color });
      painter.label(`/ ${count}`, right - unit * 2.05, y + unit * 1.7, { size: 0.45 });
    }
    y += unit * 2.6;

    const podium = [THEME.warn, THEME.silver, '#d9925a'];
    const myMeters = Math.floor(this.distance);
    rows.forEach((row, index) => {
      const age = t - revealAt(index);
      if (age <= 0) return;
      const enter = easeOut(age / 0.3);
      const rowY = y + index * rowHeight;
      const x = left + (1 - enter) * unit * 4;
      context.globalAlpha = enter;
      if (row.me) {
        painter.slant(x, rowY + unit * 0.08, width, rowHeight - unit * 0.16, withAlpha(THEME.accent, 0.22), 0.15);
      } else if (index % 2 === 0) {
        context.fillStyle = THEME.faint;
        context.fillRect(x, rowY + unit * 0.08, width, rowHeight - unit * 0.16);
      }
      const base = rowY + rowHeight * 0.68;
      painter.text(`${index + 1}`, x + unit * 0.9, base, { size: 0.6, display: true, align: 'right', color: podium[index] || THEME.quiet });
      context.beginPath();
      context.arc(x + unit * 1.4, base - unit * 0.17, unit * (row.me ? 0.15 : 0.12), 0, Math.PI * 2);
      context.fillStyle = row.me ? THEME.accent : row.rival ? row.color : withAlpha(THEME.crowd, 0.6);
      context.fill();
      painter.text(row.label, x + unit * 1.8, base, { size: 0.5, weight: 700, hud: true, color: row.rival ? row.color : THEME.text });
      painter.label(row.classTag, x + unit * 7.4, base - 1, { size: 0.34 });
      painter.text(`${Math.floor(row.meters).toLocaleString('ko-KR')} m`, right - unit * 2.6, base, { size: 0.5, hud: true, weight: 700, align: 'right' });
      if (!row.me) {
        const diff = Math.floor(row.meters) - myMeters;
        painter.label(`${diff > 0 ? '+' : diff < 0 ? '−' : '±'}${Math.abs(diff).toLocaleString('ko-KR')}`, right - unit * 0.2, base,
          { align: 'right', size: 0.34, color: diff > 0 ? THEME.danger : THEME.good });
      }
    });

    // 다 나오면: 상위 몇 %, 내 평균(또는 기준 거리)과의 차이, 넘어가기 안내
    const doneAt = revealAt(0) + 0.4;
    if (t > doneAt) {
      context.globalAlpha = easeOut((t - doneAt) / 0.4);
      const footY = y + count * rowHeight + unit * 1.1;
      painter.text(`상위 ${Math.round((myPlace / count) * 100)}%`, left, footY, { size: 0.7, display: true, color: myPlace <= topPlaces ? THEME.good : THEME.text });
      const diff = Math.round(this.distance - this.expected);
      const sign = diff >= 0 ? '+' : '−';
      painter.label(`${this.skillRaces ? '내 평균' : '기준 거리'}보다 ${sign}${Math.abs(diff).toLocaleString('ko-KR')}m`, left + unit * 4.4, footY - unit * 0.05,
        { size: 0.4, color: diff >= 0 ? THEME.good : THEME.quiet });
      painter.label('Enter · 계속', right, footY, { align: 'right', size: 0.36 });
      painter.bar({ x: left, y: footY + unit * 0.5, width, height: 3 }, (t - doneAt) / (RaceSupply.FINISH_SECONDS - doneAt), THEME.quiet);
    }
    context.globalAlpha = 1;
  }

  segmentColor(part) {
    const hazard = clamp(1 - (part.junkSeconds - 4) / 8, 0, 1) * (part.rows > 1 ? 1.2 : 1);
    return hazard > 0.6 ? withAlpha(THEME.danger, 0.7) : hazard > 0.3 ? withAlpha(THEME.warn, 0.6) : withAlpha(THEME.accent, 0.4);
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
    context.strokeStyle = THEME.road;
    context.lineWidth = unit * 0.34;
    context.strokeRect(loop.x, loop.y, loop.width, loop.height);
    context.strokeStyle = withAlpha(edgeColor, 0.75);
    context.lineWidth = LOOK.shape === 'round' ? 2 : 1;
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
        dot(this.lap * RaceSupply.LAP_METERS + fraction * RaceSupply.LAP_METERS, unit * (0.2 - i * 0.005), THEME.strong);
      }
      context.globalAlpha = 1;
    }
    const riders = this.shownRiders();
    for (const rider of riders.filter((item) => !item.rival)) dot(rider.meters, unit * 0.16, withAlpha(THEME.crowd, 0.7));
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
      context.strokeStyle = withAlpha(ring.color, 1 - age);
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
    context.shadowBlur = LOOK.glow ? unit * 0.5 * pulse : 0;
    dot(this.distance, unit * 0.27 * pulse, this.crash > 0 ? THEME.danger : THEME.accent, '#ffffff');
    context.shadowBlur = 0;
    this.drawTags(painter, loop, pulse);
  }

  // 점만으로는 눈에 잘 안 띄어서: 나("YOU")와 바로 앞 선수(거리 차이)에게 길 위를 따라다니는 작은 꼬리표.
  // 길 둘레에는 빈자리가 거의 없어서 꼬리표가 점을 덮는다 (꼬리표가 곧 표시)
  drawTags(painter, loop, pulse) {
    const { context, unit } = painter;
    const now = this.game.elapsed;
    const ahead = [...this.rivals.map((rider) => ({ ...rider, rival: true })), ...this.pool]
      .map((rider) => ({ ...rider, meters: distanceAt(rider.trace, now) }))
      .filter((rider) => rider.meters > this.distance)
      .sort((first, second) => first.meters - second.meters)[0];
    const height = unit * 0.5;
    const size = 0.34;
    const measure = (words) => {
      context.font = `700 ${Math.round(size * unit)}px ${FONTS.hud}`;
      return context.measureText(words).width + unit * 0.4;
    };
    // 바깥쪽 방향 (길의 어느 변 위에 있는지로)
    const outward = (x, y) => {
      const sides = [[Math.abs(y - (loop.y + loop.height)), 0, 1], [Math.abs(y - loop.y), 0, -1], [Math.abs(x - loop.x), -1, 0], [Math.abs(x - (loop.x + loop.width)), 1, 0]];
      const [, nx, ny] = sides.sort((first, second) => first[0] - second[0])[0];
      return [nx, ny];
    };
    const tag = (x, y, words, fill, textColor, scale = 1) => {
      const width = measure(words);
      context.save();
      context.translate(x, y);
      context.scale(scale, scale);
      painter.roundRect(-width / 2, -height / 2, width, height, height / 2, fill, '#0b1016', 1.5);
      painter.text(words, 0, unit * 0.01, { size, hud: true, weight: 700, align: 'center', baseline: 'middle', color: textColor });
      context.restore();
      return width;
    };
    const [myX, myY] = this.pointOnLoop(loop, this.distance);
    const myWords = this.crash > 0 ? '크래시' : '나';
    if (ahead) {
      let [x, y] = this.pointOnLoop(loop, ahead.meters);
      const words = `+${Math.max(1, Math.round(ahead.meters - this.distance))}m`;
      // 나와 붙어 있으면 앞 선수 꼬리표를 바깥으로 한 칸 비켜 둔다 (짧은 선으로 점과 잇는다)
      if (Math.hypot(x - myX, y - myY) < (measure(words) + measure(myWords)) / 2 + unit * 0.1) {
        const [nx, ny] = outward(x, y);
        const fromX = x;
        const fromY = y;
        x += nx * height * 1.15;
        y += ny * height * 1.15;
        context.strokeStyle = ahead.rival ? ahead.color : THEME.silver;
        context.lineWidth = 1.5;
        context.beginPath();
        context.moveTo(fromX, fromY);
        context.lineTo(x, y);
        context.stroke();
      }
      tag(x, y, words, ahead.rival ? ahead.color : THEME.silver, '#06090d');
    }
    context.shadowColor = THEME.accent;
    context.shadowBlur = LOOK.glow ? unit * 0.4 * pulse : 0;
    tag(myX, myY, myWords, this.crash > 0 ? THEME.danger : THEME.accent, '#06090d', pulse);
    context.shadowBlur = 0;
  }

  // 오른쪽 패널: 코스, 라이벌, 블록 공급, 속도
  drawPanel(painter, rect) {
    const { context, unit } = painter;
    const left = rect.x + unit * 0.5;
    const innerWidth = rect.width - unit;
    const right = left + innerWidth;
    const now = this.game.elapsed;
    let cursorY = painter.panel(rect, '레이스');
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
    painter.label('순위', left, cursorY + unit * 0.35);
    context.save();
    context.translate(left + unit * 0.9, cursorY + unit * 2.45);
    context.scale(pop, pop);
    painter.text(`${place}`, 0, 0, { size: 2.3, display: true, align: 'center', color: placeColor, glow: changeAge < 1 ? changeColor : null });
    context.restore();
    painter.text('위', left + unit * 1.95, cursorY + unit * 1.6, { size: 0.6, display: true, color: placeColor });
    painter.label(`/ ${fieldSize}`, left + unit * 1.95, cursorY + unit * 2.4, { size: 0.45 });
    if (changeAge < 2.5) {
      context.globalAlpha = Math.min(1, (2.5 - changeAge) / 0.5);
      painter.text(change.direction > 0 ? '▲' : '▼', right - unit * 1.9, cursorY + unit * 2.1, { size: 0.7, hud: true, color: changeColor });
      painter.text(`${change.from} → ${place}`, right, cursorY + unit * 2.1, { size: 0.5, hud: true, weight: 700, align: 'right', color: changeColor });
      context.globalAlpha = 1;
    }
    cursorY += unit * 2.9;

    context.fillStyle = THEME.track;
    context.fillRect(left, cursorY, innerWidth, 1);
    cursorY += unit * 0.6;
    painter.label(this.course.name, left, cursorY);
    cursorY += unit * 0.15;
    const segment = this.segmentAt(now);
    painter.text(segment.name, left, cursorY + unit * 0.55, { size: 0.62, weight: 700 });
    painter.label(`${segment.junkSeconds}초마다 ${segment.rows}줄`, right, cursorY + unit * 0.5, { align: 'right', color: THEME.warn });
    cursorY += unit * 0.95;
    // 코스 시간표: 구간마다 험한 정도로 색칠, 지금 위치 표시
    let start = 0;
    for (const part of this.course.segments) {
      const x = left + (start / RaceSupply.RACE_SECONDS) * innerWidth;
      const width = ((part.until - start) / RaceSupply.RACE_SECONDS) * innerWidth;
      context.fillStyle = this.segmentColor(part);
      context.fillRect(x + 1, cursorY, width - 2, unit * 0.22);
      start = part.until;
    }
    const nowX = left + Math.min(1, now / RaceSupply.RACE_SECONDS) * innerWidth;
    context.fillStyle = THEME.text;
    context.fillRect(nowX - 1, cursorY - 4, 2, unit * 0.22 + 8);
    cursorY += unit * 0.75;
    const urgent = this.hazardTimer < 3;
    painter.label('다음 방해 줄', left, cursorY, { color: urgent ? THEME.danger : THEME.quiet });
    painter.label(`${Math.max(0, Math.ceil(this.hazardTimer))}초`, right, cursorY, { align: 'right', color: urgent ? THEME.danger : THEME.text });
    painter.bar({ x: left, y: cursorY + unit * 0.2, width: innerWidth, height: unit * 0.12 }, this.hazardTimer / segment.junkSeconds,
      urgent ? THEME.danger : THEME.quiet);
    cursorY += unit * 0.9;

    // 순위: 길 위 라이더의 순서와 바퀴 (거리 숫자 대신 순서만). 색 표시가 길 위 점의 범례가 된다
    context.fillStyle = THEME.track;
    context.fillRect(left, cursorY, innerWidth, 1);
    cursorY += unit * 0.65;
    const lap = Math.floor(this.distance / RaceSupply.LAP_METERS) + 1;
    painter.label('순위표', left, cursorY);
    painter.label(`${lap}바퀴째`, right, cursorY, { align: 'right', color: THEME.accent });
    // 순위는 길에 안 보이는 기록까지 포함한 전체 필드 기준
    const everyone = [...this.rivals, ...this.pool].map((rider) => distanceAt(rider.trace, now)).concat(this.distance);
    const placeOf = (meters) => 1 + everyone.filter((other) => other > meters).length;
    // 표에는 라이벌 + 나 + 가장 가까운 기록 3개만 (길 위에는 더 많이 보인다)
    const shown = this.shownRiders();
    const rows = [...shown.filter((rider) => rider.rival), ...shown.filter((rider) => !rider.rival).slice(0, 3),
      { id: 'me', label: '나', color: THEME.accent, meters: this.distance, me: true }]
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
      const color = row.me ? THEME.accent : row.rival ? row.color : withAlpha(THEME.crowd, 0.7);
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
      painter.label(`${Math.floor(row.meters / RaceSupply.LAP_METERS) + 1}바퀴`, right, cursorY, { align: 'right', size: 0.36 });
    });
    cursorY = listTop + rows.length * unit * 0.6 + unit * 0.55;

    // 블록 공급
    context.fillStyle = THEME.track;
    context.fillRect(left, cursorY, innerWidth, 1);
    cursorY += unit * 0.7;
    const full = this.stock >= PieceSupply.STOCK_CAP;
    painter.label('준비된 블록', left, cursorY);
    painter.text(`${this.stock}`, right - unit * 0.9, cursorY + unit * 0.1, { size: 0.8, display: true, align: 'right', color: this.stock ? THEME.good : THEME.danger });
    painter.label(`/ ${PieceSupply.STOCK_CAP}`, right, cursorY, { align: 'right' });
    painter.bar({ x: left, y: cursorY + unit * 0.3, width: innerWidth, height: unit * 0.14 }, full ? 1 : this.progress, full ? THEME.quiet : THEME.warn);
    cursorY += unit * 1.2;

    // 속도: RPM 게이지 + 부스트
    painter.gauge({ x: left, y: cursorY, width: innerWidth, height: unit * 0.36 }, this.game.rpm, this.game.targetRpm);
    cursorY += unit * 1.95;
    const speed = this.crash > 0 ? 0 : this.pedalSpeed + this.boost;
    painter.label('속도', left, cursorY);
    painter.text(`${speed.toFixed(1)}`, right - unit * 1.1, cursorY + unit * 0.1, { size: 0.8, display: true, align: 'right' });
    painter.label('m/초', right, cursorY, { align: 'right' });
    cursorY += unit * 0.35;
    painter.bar({ x: left, y: cursorY, width: innerWidth, height: unit * 0.14 }, this.boost / 80, THEME.good);
    painter.label(this.boost > 0.3 ? `부스트 +${this.boost.toFixed(1)}` : '부스트', left, cursorY + unit * 0.55,
      { size: 0.34, color: this.boost > 0.3 ? THEME.good : THEME.quiet });
  }
}

RaceSupply.id = 'v3r';
RaceSupply.title = '레이스';
RaceSupply.howTo = ['3분 동안 비슷한 실력의 선수들보다 멀리 가세요. 페달을 밟으면 앞으로 가고, 줄을 지우면 부스트!', '꼭대기까지 쌓이면 크래시로 잠깐 멈춰요.'];
// 이번 주 코스: 모두 같은 블록 순서와 방해 줄을 받는다
RaceSupply.courseSeed = () => weekStart();
RaceSupply.RACE_SECONDS = 180;
RaceSupply.METERS_PER_REVOLUTION = 5;   // 목표 60 RPM 이면 3분에 페달로만 약 900m
RaceSupply.CADENCE_CAP = 1.3;           // 목표 RPM 의 이 배까지만 거리로 센다 (너무 빨리 돌리지 않게)
// 부스트: 줄을 지우면 점수만큼의 거리를 짧고 세게 달린다. 처음에 가장 빠르고 끝까지 고르게 느려진다.
// 길이 = 1초 + 거리/60m, 최대 BOOST_MAX_SECONDS. 싱글(14m)은 약 1.2초, 큰 줄은 3초에 몰아서 (그만큼 빠르게)
// 기준: 12~15초마다 쿼드 하나. 쿼드만 이어 하면 둘째부터 백투백(×1.5)이라 3분에 첫 쿼드 112m + 백투백 쿼드 11~14개 × 168m
// ≈ 1960~2460m. 페달 900m 는 전체의 27~31% (약 30%). 보너스(js/engine.js): T-스핀 더블 1200점 = 168m, 콤보 한 번마다 +7m
RaceSupply.BOOST_METERS_PER_POINT = 0.14; // 싱글 +14m, 더블 +42m, 트리플 +70m, 쿼드 +112m, 백투백 쿼드 +168m (레벨 없음)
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
RaceSupply.LAP_METERS = 800;            // 보드 둘레 길 한 바퀴 (페달만으로 3분에 1바퀴 남짓, 쿼드를 꾸준히 하면 3~4바퀴)
RaceSupply.LOOP_OFFSET = 0.42;          // 보드 가장자리에서 길까지 (칸)
RaceSupply.NEARBY_COUNT = 6;            // 길에 함께 보여 줄 비슷한 거리의 기록 수

// 실력: 이 학생의 최근 완주 레이스(최대 SKILL_RECENT_RACES 판, 최근일수록 무겁게)의 평균 거리.
// 첫 레이스면 기준 거리 = 목표 RPM 으로 3분 페달 + EXPECTED_QUAD_SECONDS 마다 쿼드 하나 (60 RPM 이면 약 3,080m)
RaceSupply.EXPECTED_QUAD_SECONDS = 13.5;
RaceSupply.SKILL_RECENT_RACES = 5;
RaceSupply.baselineDistance = (targetRpm) => {
  const pedal = (targetRpm / 60) * RaceSupply.METERS_PER_REVOLUTION * RaceSupply.RACE_SECONDS;
  const quads = RaceSupply.RACE_SECONDS / RaceSupply.EXPECTED_QUAD_SECONDS; // 첫 쿼드 + 나머지는 백투백
  return pedal + RaceSupply.spurt(800).meters + (quads - 1) * RaceSupply.spurt(800 * 1.5).meters;
};
RaceSupply.expectedDistance = (player, games, targetRpm) => {
  const recent = games
    .filter((record) => record.variantId === RaceSupply.id && record.endReason === 'time' && Array.isArray(record.distanceTrace)
      && record.grade === player.grade && record.classNo === player.classNo && record.studentNo === player.studentNo)
    .sort((first, second) => second.startedAt - first.startedAt)
    .slice(0, RaceSupply.SKILL_RECENT_RACES);
  if (!recent.length) return { meters: RaceSupply.baselineDistance(targetRpm), races: 0 };
  let sum = 0;
  let weights = 0;
  recent.forEach((record, index) => {
    sum += record.score / (index + 1);
    weights += 1 / (index + 1);
  });
  return { meters: sum / weights, races: recent.length };
};
// 가짜 선수 9명의 최종 거리 (예상 거리에 대한 비율). 예상보다 앞선 선수는 하나뿐이라 예상대로면 10명 중 2위 = 상위 20%.
// 0번 = TARGET 라이벌, 1번 = CHASER 라이벌 (3% 뒤라 조금만 못 해도 따라잡힌다)
RaceSupply.FIELD_SPREAD = [1.07, 0.97, 0.94, 0.91, 0.88, 0.85, 0.82, 0.79, 0.75];
// 실제 기록이 자리를 채우려면 최종 거리가 목표에서 예상 거리의 이 비율 안이어야 한다.
// 자리 간격(3%)의 절반이라 실제 기록을 써도 순서와 "예상대로면 2위"가 지켜진다. 넓히면 기록을 더 자주 쓰는 대신 덜 정확하다
RaceSupply.RECORD_TOLERANCE = 0.015;
RaceSupply.RIDER_NAMES = [
  '번개다리', '페달왕', '쿼드장인', '블록요정', '치타소년', '불꽃바퀴', '라임소다', '별똥별', '모래바람', '은하수',
  '두부킥', '감자칩', '호랑이발', '파란번개', '쌩쌩이', '토끼질주', '회오리', '미니탱크', '젤리곰', '꿀벌라이더',
  '네온여우', '터보냥이', '쿼드킹', '픽셀라이더', '로켓77', '민트초코', '대시대시', '별페달', '혜성', '불꽃09',
  '모찌떡', '무중력', '키위', '노바', '구름타기',
];
// 연출 시간 (초)
RaceSupply.INTRO_HEAD = 0.6;            // 그리드 카드가 나오기 시작하는 때
RaceSupply.INTRO_STEP = 0.25;           // 카드 사이 간격
RaceSupply.INTRO_SECONDS = 6;           // 소개 전체 (Enter 로 건너뛴다)
RaceSupply.FINISH_FLAG_SECONDS = 1.4;   // FINISH 글자
RaceSupply.FINISH_STEP = 0.18;          // 순위 줄 사이 간격
RaceSupply.FINISH_SECONDS = 15;         // 이만큼 지나면 결과 화면으로 (Enter 로 바로)
