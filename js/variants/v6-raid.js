// V6 보스 레이드 (협동): 여러 명이 각자 자전거로 V3c 블록 컨베이어를 하면서 한 보스를 같이 쓰러뜨린다.
// 보스 판정은 방장 태블릿이 한다 (js/raid/boss.js). 이 태블릿은 자기 판을 하면서
// - 페달과 줄 지우기를 피해로 보내고 (내 화면에는 바로 보인다),
// - 보스 소식을 받아 방해 줄(공격), 도움(방해 줄 치우기), 단계, 충전 공격, 보호막, 끝을 보여 준다.
// 꼭대기까지 쌓으면 끝나지 않고 쓰러짐: 아래 줄을 덜어내고 잠깐 쉰다. 팀이 페달을 밟을수록 빨리 일어난다.
// 연결: main 이 settings.raid 에 RaidSession(js/raid/session.js)을 넣어 준다.
import { clamp } from './base.js';
import { ConveyorSupply } from './v3c-conveyor.js';
import { PieceSupply } from './v3-supply.js';
import { THEME, PIECE_COLORS, withAlpha } from '../draw.js';
import { BOARD_WIDTH, BOARD_HEIGHT } from '../engine.js';
import { RAID, BOSS_NAME, pedalDamage, clearDamage } from '../raid/boss.js';
import { RaidScene } from '../raid/raid-scene.js';

const easeOut = (progress) => 1 - (1 - clamp(progress, 0, 1)) ** 3;
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export class RaidVariant extends ConveyorSupply {
  constructor(game) {
    super(game);
    this.session = game.settings.raid;
    // 끝은 보스가 정한다. 소식이 끝내 안 오면(연결 끊김) 레이드 시각이 끝을 한참 지났을 때 이 태블릿이 끝낸다 (checkEnded)
    game.settings.maxSeconds = Infinity;
    this.junkTimer = Infinity;  // 방해 줄은 보스 공격으로만 온다
    this.pendingUnits = 0;      // 아직 보내지 않은 페달 (목표 RPM 으로 밟은 초)
    this.flushTimer = 0;
    this.damage = 0;            // 내가 넣은 피해 (내 화면용 추정. 기록은 보스 쪽 값을 쓴다)
    this.down = 0;              // 쓰러져 쉬는 남은 시간
    this.downs = 0;
    this.heals = 0;             // 내가 치워 준 방해 줄
    this.helped = 0;            // 팀원이 치워 준 내 방해 줄
    this.result = null;         // 'won' | 'lost'
    this.endInfo = null;
    this.round = this.view?.round;
    this.scene = new RaidScene(this); // 보스·공격·도움을 그림으로 (js/raid/raid-scene.js)
  }

  // 끝 소식을 놓쳤어도 (연결이 끊겼다 돌아옴) 보스 상태가 끝났으면 끝낸다
  checkEnded() {
    const view = this.view;
    if (!this.result && view && this.raidTime > RAID.SECONDS + RaidVariant.END_GRACE_SECONDS) {
      this.result = 'unknown';
      this.game.engine.end('time');
      return;
    }
    if (this.result || !view || view.round !== this.round || !['won', 'lost'].includes(view.status)) return;
    this.onRaid({ type: 'end', result: view.status, seconds: Math.round(view.t), hpLeft: view.hpLeft });
  }

  get view() { return this.session.view; }
  get me() { return this.session.me; }
  get raidTime() { return this.session.raidTime(); }
  level() { return 1; }
  usesLevel() { return false; }

  multiplier() {
    const view = this.view;
    if (!view) return 1;
    if (this.raidTime < view.stunUntil) return RAID.STUN_MULTIPLIER;
    if (view.shield) return RAID.SHIELD_LEAK;
    return 1;
  }

  stackHeight() {
    const top = this.game.engine.grid.findIndex((row) => row.some(Boolean));
    return top < 0 ? 0 : BOARD_HEIGHT - top;
  }

  junkRows() { return this.game.engine.grid.filter((row) => row.includes('G')).length; }

  teammates() { return this.session.memberList().filter((member) => member.id !== this.me); }

  update(deltaSeconds) {
    super.update(deltaSeconds);
    const game = this.game;
    if (game.engine.over) return;
    const running = this.view?.status === 'running' && this.raidTime >= 0;
    // 페달 → 피해 (목표 RPM 의 130% 까지만)
    const cap = ((game.targetRpm * RAID.CADENCE_CAP) / 60) * deltaSeconds;
    const revolutions = clamp(game.revolutionsDelta, 0, cap);
    if (running && this.down <= 0 && revolutions > 0) {
      const units = revolutions / (game.targetRpm / 60);
      this.pendingUnits += units;
      this.damage += pedalDamage(units) * this.multiplier();
    }
    this.flushTimer -= deltaSeconds;
    if (this.flushTimer <= 0) {
      this.flushTimer = RaidVariant.FLUSH_SECONDS;
      if (this.pendingUnits > 0) {
        this.session.push({ type: 'pedal', units: Math.round(this.pendingUnits * 1000) / 1000 });
        // 페달 불꽃: 보드에서 보스로
        this.scene.launch({ kind: 'spark', from: 'board-corner', to: 'boss', color: THEME.good, size: clamp(this.pendingUnits * 3, 0.4, 1.5), duration: 0.55, hit: 0.04 });
      }
      this.pendingUnits = 0;
    }
    // 쓰러짐: 팀원이 페달을 밟을수록 빨리 일어난다
    if (this.down > 0) {
      const assist = this.teammates().length ? RaidVariant.REVIVE_ASSIST * Math.min(1, this.view?.teamRatio || 0) : 0;
      this.down -= deltaSeconds * (1 + assist);
      if (this.down <= 0) this.feed('다시 출발!', THEME.good);
    }
    for (const entry of this.session.takeLog()) this.onRaid(entry);
    this.checkEnded();
    this.session.report({ ratio: game.rpm / game.targetRpm, stack: this.stackHeight(), junk: this.junkRows(), downed: this.down > 0 });
    this.scene.update(deltaSeconds);
  }

  // 일시정지 중 (main 이 부른다): 보스 소식만 받는다. 공격은 맞지 않고, 레이드가 끝났으면 판을 끝낸다
  idle() {
    for (const entry of this.session.takeLog()) if (entry.type === 'end') this.onRaid(entry);
    this.checkEnded();
    this.session.report({ ratio: 0, stack: this.stackHeight(), junk: this.junkRows(), downed: this.down > 0 });
  }

  feed(text, color = THEME.text, shake = false) {
    this.game.engine.events.push({ type: 'feed', text, color, shake });
  }

  banner(title, sub, color, strong = true) {
    this.game.engine.events.push({ type: 'banner', title, sub, color, strong });
  }

  // 보스 소식
  onRaid(entry) {
    const engine = this.game.engine;
    const mine = entry.target === this.me;
    switch (entry.type) {
      case 'warn':
        if (entry.kind === 'target') {
          if (mine) this.banner('보스가 나를 노려요!', `${RAID.WARN_SECONDS}초 뒤 방해 줄 ${entry.rows}줄`, THEME.danger);
          else this.feed(`보스가 ${entry.targetLabel}을(를) 노려요`, THEME.warn);
        } else {
          this.feed(`보스 공격 준비  ·  ${RAID.WARN_SECONDS}초 뒤 모두 ${entry.rows}줄`, THEME.warn);
        }
        break;
      case 'attack':
        // 일시정지했다 돌아온 경우처럼 오래된 공격은 맞지 않는다
        if (this.raidTime - entry.t > RaidVariant.STALE_ATTACK_SECONDS) break;
        // 주먹을 내려치면 방해 블록이 날아가고, 내 보드에 닿을 때 방해 줄이 생긴다
        this.scene.throwFist();
        if (entry.kind === 'all' || mine) {
          if (this.down > 0) this.feed('쓰러져 있어서 공격을 피했어요', THEME.quiet);
          else {
            this.scene.launch({ kind: 'junk', from: 'fist', to: 'board-bottom', count: entry.rows * 3, duration: RaidVariant.JUNK_FLIGHT_SECONDS, arc: 0.35,
              onArrive: () => { if (!engine.over && this.down <= 0) engine.addGarbage(entry.rows); } });
          }
        } else {
          this.feed(`${entry.targetLabel}에게 방해 줄 ${entry.rows}줄`, THEME.quiet);
        }
        for (const member of this.teammates()) {
          if (entry.kind === 'all' || entry.target === member.id) {
            this.scene.launch({ kind: 'junk', from: 'fist', to: `member:${member.id}`, count: entry.rows, size: 0.6, duration: RaidVariant.JUNK_FLIGHT_SECONDS, arc: 0.2 });
          }
        }
        break;
      case 'cleanse':
        // 초록 + 가 돕는 사람에게서 도움 받는 사람에게 날아간다
        if (entry.to === this.me) {
          this.scene.launch({ kind: 'heal', from: `member:${entry.from}`, to: 'board-bottom', duration: 0.6, arc: 0.3, onArrive: () => {
            if (!engine.grid[BOARD_HEIGHT - 1].includes('G')) return;
            engine.removeBottomRow();
            this.helped++;
            this.scene.helpFlash = 1;
            this.feed(`${entry.fromLabel}이(가) 방해 줄을 치워 줬어요!`, THEME.good);
          } });
        } else if (entry.from === this.me) {
          this.heals++;
          this.scene.launch({ kind: 'heal', from: 'board-top', to: `member:${entry.to}`, duration: 0.6, arc: 0.3 });
          this.feed(`도움!  ·  ${entry.toLabel}의 방해 줄을 치웠어요`, THEME.good);
        } else {
          this.scene.launch({ kind: 'heal', from: `member:${entry.from}`, to: `member:${entry.to}`, duration: 0.6, arc: 0.6 });
        }
        break;
      case 'phase':
        this.banner(`${entry.phase}단계`, entry.phase === 2 ? '보스가 화났어요' : '마지막 단계!', THEME.warn);
        break;
      case 'charge-start':
        this.banner('충전 공격!', `${entry.seconds}초 안에 다 같이 페달을 힘껏!`, THEME.danger);
        break;
      case 'charge-result':
        this.scene.orbResult(entry.ok);
        if (entry.ok) this.banner('보스 기절!', `${entry.stun}초 동안 피해 ×${RAID.STUN_MULTIPLIER}`, THEME.good);
        else this.banner('충전 공격을 못 막았어요', `모두 방해 줄 ${RAID.CHARGE_FAIL_ROWS}줄`, THEME.danger, false);
        break;
      case 'shield-up':
        this.banner('보호막!', entry.need > 1 ? `서로 다른 ${entry.need}명이 줄을 지워 깨세요` : '줄을 지워 깨세요', THEME.accent);
        break;
      case 'pip':
        this.feed(entry.by === this.me ? `보호막을 깼어요!  ·  ${entry.left}칸 남음` : `${entry.label} 보호막 깨기  ·  ${entry.left}칸 남음`,
          THEME.accent);
        break;
      case 'shield-down':
        this.banner('보호막 파괴!', '다시 제대로 피해가 들어가요', THEME.accent);
        break;
      case 'shield-fade':
        this.feed('보호막이 사라졌어요', THEME.quiet);
        break;
      case 'enrage':
        this.banner('보스 폭주!', '공격이 잦아져요. 끝까지 버텨요!', THEME.danger);
        break;
      case 'join':
        if (entry.member !== this.me) this.feed(`${entry.label} ${entry.back ? '다시 ' : ''}합류!`, THEME.accent);
        break;
      case 'leave':
        if (entry.member !== this.me) this.feed(`${entry.label} 연결 끊김  ·  보스 체력이 그만큼 줄어요`, THEME.quiet);
        break;
      case 'down':
        if (entry.member !== this.me) this.feed(`${entry.label} 쓰러짐  ·  페달로 도와주세요`, THEME.quiet);
        break;
      case 'end':
        if (this.result) break;
        this.result = entry.result;
        this.endInfo = entry;
        engine.end(entry.result === 'won' ? 'raid-won' : 'raid-lost');
        break;
      default:
        break;
    }
  }

  onEvent(event) {
    super.onEvent(event);
    const engine = this.game.engine;
    if (event.type === 'clear' || event.type === 'tspin') {
      const lines = event.type === 'clear' ? event.count : 0;
      this.session.push({ type: 'clear', lines, points: event.points });
      const amount = clearDamage(event.points) * this.multiplier();
      this.damage += amount;
      // 지운 줄이 블록 화살이 되어 보스에게 날아간다 (줄 수와 보너스만큼 많고 크게)
      const big = lines >= 3 || !!event.spin || event.backToBack;
      const rowY = event.rows?.length ? (event.rows.reduce((sum, row) => sum + row, 0) / event.rows.length - 2) / 20 : 0.5;
      const colors = event.spin ? [PIECE_COLORS.T] : lines >= 4 ? [PIECE_COLORS.I, '#ffffff'] : ['#ffffff', THEME.good];
      this.scene.launch({ kind: 'bolt', from: { board: true, fy: rowY }, to: 'boss', count: 2 + lines * 2, colors, size: big ? 1.3 : 1,
        duration: 0.55, arc: 0.3, hit: big ? 1 : 0.5, onArrive: () => this.scene.numbers.push({ amount, at: this.game.elapsed, big }) });
    } else if (event.type === 'over' && ['blocked', 'lockout', 'garbage'].includes(event.reason)) {
      // 쓰러짐: 끝내지 않고 아래 줄을 덜어낸 뒤 잠깐 쉰다
      engine.over = false;
      engine.overReason = null;
      engine.piece = null;
      engine.holdUsed = false;
      const empty = () => Array.from({ length: BOARD_WIDTH }, () => null);
      engine.grid = [...Array.from({ length: RaidVariant.DOWN_ROWS }, empty), ...engine.grid.slice(0, BOARD_HEIGHT - RaidVariant.DOWN_ROWS)];
      engine.combo = -1;
      engine.backToBack = false;
      this.down = RaidVariant.DOWN_SECONDS;
      this.downs++;
      this.feed(`쓰러졌어요!  ·  ${RaidVariant.DOWN_SECONDS}초 쉬기`, THEME.danger, true);
    }
  }

  boardFrozen() { return this.down > 0; }

  // 나에게 오는 공격까지 남은 시간 (없으면 null)
  incomingIn() {
    const attack = this.view?.attack;
    if (!attack || (attack.kind === 'target' && attack.target !== this.me)) return null;
    return Math.max(0, attack.at - this.raidTime);
  }

  frameWarmth() {
    if (this.down > 0) return 1;
    const incoming = this.incomingIn();
    return incoming === null ? 0 : clamp(1 - incoming / RAID.WARN_SECONDS, 0, 1) * 0.8;
  }

  statusText() {
    if (this.down > 0) return `쓰러졌어요! ${Math.ceil(this.down)}초 뒤 다시${this.teammates().length ? ' (팀이 밟을수록 빨라요)' : ''}`;
    if (this.view?.charge) return '충전 공격! 페달을 힘껏 밟으세요!';
    if (this.view?.attack?.kind === 'target' && this.view.attack.target === this.me) return '보스가 나를 노려요! 줄을 지워 대비하세요';
    if (!this.session.offline && !this.session.connected) return '연결이 끊겼어요. 다시 연결하는 중… (게임은 계속돼요)';
    return super.statusText();
  }

  headline() { return { label: '내 피해', value: Math.floor(this.damage).toLocaleString('ko-KR'), unit: '' }; }
  rankValue() { return Math.floor(this.damage); }
  remainingSeconds() { return Math.max(0, RAID.SECONDS - Math.max(0, this.raidTime)); }

  summaryExtras() {
    const view = this.view;
    const me = view?.members?.[this.me];
    return {
      score: Math.floor(me && !this.session.offline ? me.damage : this.damage),
      puzzleScore: this.game.engine.score,
      raidResult: this.result || 'quit',
      teamSize: view ? view.order.length : 1,
      bossHpLeft: view ? Math.round((Math.max(0, view.hp) / view.maxHp) * 100) : null,
      heals: this.heals,
      helped: this.helped,
      pips: me?.pips ?? 0,
      downs: this.downs,
      raidRoom: this.session.room || 'offline',
    };
  }

  // ---------- 화면 ----------
  topStripCells() { return ConveyorSupply.STRIP_CELLS + RaidVariant.BOSS_CELLS; }

  drawTopStrip(painter, strip, board) {
    const unit = painter.unit;
    // 컨베이어를 먼저, 그 위에 보스와 날아가는 것들 (js/raid/raid-scene.js)
    this.scene.boardRect = board;
    super.drawTopStrip(painter, { ...strip, y: strip.y + unit * RaidVariant.BOSS_CELLS, height: strip.height - unit * RaidVariant.BOSS_CELLS }, board);
    this.scene.drawStrip(painter, strip, board);
  }

  // 내 보드 위: 올라올 줄 미리 보기, 조준선, 쓰러짐
  drawBoardOverlay(painter, board) { this.scene.drawBoard(painter, board); }

  // 오른쪽 패널: 팀 카드, 그 아래 내 페달 게이지와 블록 공급
  drawPanel(painter, rect) {
    const { unit } = painter;
    const bottomSpace = unit * 4.4;
    this.scene.drawRoster(painter, rect, bottomSpace);
    const left = rect.x + unit * 0.5;
    const innerWidth = rect.width - unit;
    const bottomY = rect.y + rect.height - bottomSpace + unit * 0.6;
    painter.gauge({ x: left, y: bottomY, width: innerWidth, height: unit * 0.4 }, this.game.rpm, this.game.targetRpm);
    const full = this.stock >= PieceSupply.STOCK_CAP;
    painter.label(`준비된 블록 ${this.stock}/${PieceSupply.STOCK_CAP}`, left, bottomY + unit * 2.0, { color: this.stock ? THEME.text : THEME.danger, size: 0.38 });
    painter.bar({ x: left, y: bottomY + unit * 2.25, width: innerWidth, height: unit * 0.16 }, full ? 1 : this.progress, full ? THEME.quiet : THEME.warn);
  }

  // ---------- 끝 장면 (main 이 결과 화면 전에 보여 준다) ----------
  finishSeconds() { return RaidVariant.FINISH_SECONDS; }

  drawFinish(painter, screen, t) {
    const { context, unit } = painter;
    const won = this.result === 'won';
    context.fillStyle = withAlpha(THEME.background, 0.88 * easeOut(t / 0.4));
    context.fillRect(screen.x, screen.y, screen.width, screen.height);
    const centerX = screen.x + screen.width / 2;
    const centerY = screen.y + screen.height * 0.42;
    const enter = easeOut(t / 0.5);
    const color = won ? THEME.good : THEME.warn;
    context.globalAlpha = enter;
    const lineWidth = Math.min(screen.width * 0.7, unit * 26) * enter;
    context.fillStyle = color;
    context.fillRect(centerX - lineWidth / 2, centerY - unit * 2.6, lineWidth, 3);
    context.fillRect(centerX - lineWidth / 2, centerY + unit * 1.1, lineWidth, 3);
    painter.text(won ? '토벌 성공!' : '보스가 도망쳤어요', centerX, centerY, { size: 2.4 - enter * 0.3, display: true, align: 'center', color: THEME.text, glow: color });
    const sub = won ? `${clock(this.endInfo?.seconds ?? RAID.SECONDS)} 만에 ${BOSS_NAME}을(를) 쓰러뜨렸어요`
      : `${BOSS_NAME}의 체력 ${Math.ceil((this.endInfo?.hpLeft ?? 0) * 100)}% 남음 · 다음엔 꼭!`;
    painter.text(sub, centerX, centerY + unit * 2.2, { size: 0.6, weight: 700, align: 'center', color: THEME.quiet });
    // 팀 전체 (공평하게: 피해 순위가 아니라 함께 한 일)
    const members = this.session.memberList();
    const teamHeals = members.reduce((sum, member) => sum + (member.heals || 0), 0);
    const items = [['함께한 사람', `${members.length}명`], ['서로 도운 횟수', `${teamHeals}번`], ['내 피해', Math.floor(this.damage).toLocaleString('ko-KR')], ['내가 도운 횟수', `${this.heals}번`]];
    const step = unit * 6;
    items.forEach(([label, value], index) => {
      const appear = easeOut((t - 0.6 - index * 0.15) / 0.3);
      if (appear <= 0) return;
      const x = centerX + (index - (items.length - 1) / 2) * step;
      context.globalAlpha = appear;
      painter.label(label, x, centerY + unit * 3.6, { align: 'center', size: 0.4 });
      painter.text(value, x, centerY + unit * 4.6, { size: 0.85, display: true, align: 'center', color: THEME.text });
    });
    context.globalAlpha = 1;
  }
}

RaidVariant.id = 'v6';
RaidVariant.title = 'V6 보스 레이드 (협동)';
RaidVariant.howTo = ['여럿이 함께 보스를 쓰러뜨려요. 페달과 줄 지우기가 보스에게 피해를 줘요.', '보스는 방해 줄로 공격해요. 두 줄 이상 지우면 팀원의 방해 줄을 치워 줘요.'];
RaidVariant.BOSS_CELLS = 3.7;             // 컨베이어 위에 더하는 높이 (칸): 체력 줄 + 보스 자리 (보스는 왼쪽 패널 위에 선다)
RaidVariant.JUNK_FLIGHT_SECONDS = 0.45;   // 방해 블록이 주먹에서 보드까지 날아가는 시간
RaidVariant.FLUSH_SECONDS = 0.25;         // 페달 피해를 모아 보내는 간격
RaidVariant.DOWN_ROWS = 10;               // 쓰러지면 덜어내는 아래 줄
RaidVariant.DOWN_SECONDS = 5;
RaidVariant.REVIVE_ASSIST = 0.6;          // 팀 평균 페달이 목표면 이만큼 빨리 일어난다
RaidVariant.STALE_ATTACK_SECONDS = 3;     // 이보다 오래된 공격 소식은 무시
RaidVariant.END_GRACE_SECONDS = 15;
RaidVariant.FINISH_SECONDS = 5;
