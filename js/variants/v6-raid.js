// V6 보스 레이드 (협동): 여러 명이 각자 자전거로 V3c 블록 컨베이어를 하면서 한 보스를 같이 쓰러뜨린다.
// 보스 판정은 방장 태블릿이 한다 (js/raid/boss.js). 이 태블릿은 자기 판을 하면서
// - 페달과 줄 지우기를 피해로 보내고 (내 화면에는 바로 보인다),
// - 보스 소식을 받아 방해 줄(공격), 도움(방해 줄 치우기), 단계, 충전 공격, 보호막, 끝을 보여 준다.
// 꼭대기까지 쌓으면 끝나지 않고 쓰러짐: 아래 줄을 덜어내고 잠깐 쉰다. 팀이 페달을 밟을수록 빨리 일어난다.
// 연결: main 이 settings.raid 에 RaidSession(js/raid/session.js)을 넣어 준다.
import { clamp } from './base.js';
import { ConveyorSupply } from './v3c-conveyor.js';
import { PieceSupply } from './v3-supply.js';
import { THEME, withAlpha } from '../draw.js';
import { BOARD_WIDTH, BOARD_HEIGHT } from '../engine.js';
import { RAID, BOSS_NAME, pedalDamage, clearDamage } from '../raid/boss.js';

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
    this.hits = [];             // 보스 막대 위에 뜨는 피해 숫자 { amount, at, big }
    this.result = null;         // 'won' | 'lost'
    this.endInfo = null;
    this.lastHp = null;
    this.hpShake = 0;
    this.round = this.view?.round;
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
      if (this.pendingUnits > 0) this.session.push({ type: 'pedal', units: Math.round(this.pendingUnits * 1000) / 1000 });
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
    // 보스 체력이 줄면 막대가 흔들린다
    const hp = this.view?.hp;
    if (this.lastHp !== null && hp < this.lastHp - 0.5) this.hpShake = 0.25;
    this.lastHp = hp ?? null;
    this.hpShake = Math.max(0, this.hpShake - deltaSeconds);
    this.hits = this.hits.filter((hit) => game.elapsed - hit.at < 1.2);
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
        if (entry.kind === 'all' || mine) {
          if (this.down > 0) this.feed('쓰러져 있어서 공격을 피했어요', THEME.quiet);
          else engine.addGarbage(entry.rows);
        } else {
          this.feed(`${entry.targetLabel}에게 방해 줄 ${entry.rows}줄`, THEME.quiet);
        }
        break;
      case 'cleanse':
        if (entry.to === this.me) {
          const bottom = engine.grid[BOARD_HEIGHT - 1];
          if (bottom.includes('G')) {
            engine.removeBottomRow();
            this.helped++;
            this.feed(`${entry.fromLabel}이(가) 방해 줄을 치워 줬어요!`, THEME.good);
          }
        } else if (entry.from === this.me) {
          this.heals++;
          this.feed(`도움!  ·  ${entry.toLabel}의 방해 줄을 치웠어요`, THEME.good);
        }
        break;
      case 'phase':
        this.banner(`${entry.phase}단계`, entry.phase === 2 ? '보스가 화났어요' : '마지막 단계!', THEME.warn);
        break;
      case 'charge-start':
        this.banner('충전 공격!', `${entry.seconds}초 안에 다 같이 페달을 힘껏!`, THEME.danger);
        break;
      case 'charge-result':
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
      this.hits.push({ amount, at: this.game.elapsed, big: lines >= 3 || !!event.spin });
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
    // 컨베이어를 먼저 그리고 보스 막대로 덮는다 (레일 받침이 위로 뻗어 있다)
    super.drawTopStrip(painter, { ...strip, y: strip.y + unit * RaidVariant.BOSS_CELLS, height: strip.height - unit * RaidVariant.BOSS_CELLS }, board);
    this.drawBossBar(painter, { x: board.x - unit * 7.25, y: strip.y + unit * 0.15, width: board.width + unit * 14.5, height: unit * (RaidVariant.BOSS_CELLS - 0.3) });
  }

  drawBossBar(painter, rect) {
    const { context, unit } = painter;
    const view = this.view;
    if (!view) return;
    const t = this.raidTime;
    const fraction = clamp(view.hp / view.maxHp, 0, 1);
    const stunned = t < view.stunUntil;
    const shake = this.hpShake > 0 ? Math.sin(this.hpShake * 80) * unit * 0.12 : 0;
    const color = stunned ? THEME.good : view.enraged ? THEME.danger : view.phase === 3 ? '#ff5c8a' : view.phase === 2 ? THEME.warn : '#ff7a3d';
    painter.chamfer(rect.x, rect.y, rect.width, rect.height, unit * 0.4, THEME.panel, withAlpha(color, 0.6), 1.5);
    const left = rect.x + unit * 0.5;
    const right = rect.x + rect.width - unit * 0.5;

    // 이름과 단계
    painter.label('보스', left, rect.y + unit * 0.62, { color, size: 0.38 });
    painter.text(BOSS_NAME, left + unit * 1.2, rect.y + unit * 0.68, { size: 0.55, weight: 900, color: THEME.text });
    const phaseText = view.enraged ? '폭주' : `${view.phase}단계`;
    painter.text(phaseText, left + unit * 4.4, rect.y + unit * 0.66, { size: 0.45, hud: true, weight: 700, color });
    // 오른쪽: 남은 시간과 연결
    const remaining = Math.max(0, RAID.SECONDS - Math.max(0, t));
    painter.text(clock(remaining), right, rect.y + unit * 0.7, { size: 0.6, hud: true, weight: 700, align: 'right', color: remaining < 30 ? THEME.danger : THEME.text });
    const session = this.session;
    const link = session.offline ? '혼자 연습' : session.connected
      ? `방 ${session.room}${session.isHost ? ' · 방장' : ''}${session.rtt !== null ? ` · ${session.rtt}ms` : ''}` : '연결 끊김';
    painter.label(link, right - unit * 2.1, rect.y + unit * 0.66, { align: 'right', size: 0.34, color: session.offline || session.connected ? THEME.quiet : THEME.danger });

    // 체력 막대 (단계 경계 표시)
    const barRect = { x: left + shake, y: rect.y + unit * 0.92, width: right - left, height: unit * 0.42 };
    painter.bar(barRect, fraction, color, { ticks: [0.66, 0.33] });
    painter.text(`${Math.ceil(fraction * 100)}%`, barRect.x + barRect.width - unit * 0.12, barRect.y + barRect.height - unit * 0.06,
      { size: 0.36, hud: true, weight: 700, align: 'right', color: '#06090d' });
    // 보호막: 막대 위 줄무늬 + 칸
    if (view.shield) {
      context.save();
      context.beginPath();
      context.rect(barRect.x, barRect.y, barRect.width * fraction, barRect.height);
      context.clip();
      context.fillStyle = withAlpha(THEME.accent, 0.45);
      for (let x = barRect.x - barRect.height + ((painter.time * 30) % (unit * 0.5)); x < barRect.x + barRect.width; x += unit * 0.5) {
        context.beginPath();
        context.moveTo(x, barRect.y + barRect.height);
        context.lineTo(x + unit * 0.2, barRect.y + barRect.height);
        context.lineTo(x + unit * 0.2 + barRect.height, barRect.y);
        context.lineTo(x + barRect.height, barRect.y);
        context.fill();
      }
      context.restore();
    }
    // 내가 넣은 피해 숫자
    for (const hit of this.hits) {
      const age = this.game.elapsed - hit.at;
      context.globalAlpha = 1 - age / 1.2;
      painter.text(`-${Math.round(hit.amount)}`, barRect.x + barRect.width * fraction, barRect.y - unit * 0.1 - age * unit * 0.8,
        { size: hit.big ? 0.7 : 0.5, display: true, align: 'center', color: THEME.good });
    }
    context.globalAlpha = 1;

    // 아래 줄: 지금 보스가 하는 일
    const lineY = rect.y + unit * 1.9;
    const charge = view.charge;
    if (charge) {
      const left2 = Math.max(0, charge.endsAt - t);
      const blink = 0.6 + 0.4 * Math.sin(painter.time * 10);
      painter.text('충전 공격 막기', left, lineY, { size: 0.45, weight: 900, color: withAlpha(THEME.danger, blink) });
      painter.bar({ x: left + unit * 3.6, y: lineY - unit * 0.3, width: right - left - unit * 5.4, height: unit * 0.3 }, charge.meter, THEME.good);
      painter.text(`${Math.ceil(left2)}초`, right, lineY, { size: 0.45, hud: true, weight: 700, align: 'right', color: THEME.danger });
    } else if (stunned) {
      painter.text(`기절!  피해 ×${RAID.STUN_MULTIPLIER}  ·  ${Math.ceil(view.stunUntil - t)}초`, left, lineY, { size: 0.45, weight: 900, color: THEME.good });
    } else if (view.shield) {
      painter.text('보호막', left, lineY, { size: 0.45, weight: 900, color: THEME.accent });
      for (let pip = 0; pip < view.shield.need; pip++) {
        const broken = pip < view.shield.by.length;
        const x = left + unit * 1.8 + pip * unit * 0.65;
        context.fillStyle = broken ? 'rgba(255,255,255,0.12)' : THEME.accent;
        context.fillRect(x, lineY - unit * 0.36, unit * 0.45, unit * 0.4);
      }
      painter.label(`서로 다른 사람이 줄을 지워 깨기  ·  피해 ×${RAID.SHIELD_LEAK}`, left + unit * 2.1 + view.shield.need * unit * 0.65, lineY - unit * 0.04, { size: 0.36 });
    } else if (view.attack) {
      const inSeconds = Math.max(0, view.attack.at - t);
      const target = view.attack.kind === 'target';
      const text = target ? `${view.attack.target === this.me ? '나에게' : `${view.attack.targetLabel}에게`} 방해 줄 ${view.attack.rows}줄`
        : `모두에게 방해 줄 ${view.attack.rows}줄`;
      painter.text(`공격까지 ${inSeconds.toFixed(1)}초  ·  ${text}`, left, lineY, { size: 0.45, weight: 900, color: THEME.danger });
    } else {
      const next = Math.max(0, view.nextAttackAt - t);
      painter.label(`다음 공격까지 ${Math.ceil(next)}초`, left, lineY - unit * 0.04, { size: 0.38 });
    }
  }

  // 오른쪽 패널: 팀원과 내 페달
  drawPanel(painter, rect) {
    const { unit } = painter;
    const left = rect.x + unit * 0.5;
    const innerWidth = rect.width - unit;
    const members = this.session.memberList();
    let cursorY = painter.panel(rect, `팀  ${members.length}명`);
    const bottomSpace = unit * 4.6;
    const rowHeight = unit * 1.45;
    const fits = Math.max(1, Math.floor((rect.y + rect.height - bottomSpace - cursorY) / rowHeight));
    // 나를 맨 위에
    const ordered = [...members.filter((member) => member.id === this.me), ...members.filter((member) => member.id !== this.me)];
    ordered.slice(0, ordered.length > fits ? fits - 1 : fits).forEach((member) => {
      const me = member.id === this.me;
      const stale = !member.bot && !member.connected;
      const ratio = me ? this.game.rpm / this.game.targetRpm : member.ratio;
      const stack = me ? this.stackHeight() : member.stack;
      const downed = me ? this.down > 0 : member.downed;
      const nameColor = me ? THEME.accent : stale ? THEME.quiet : THEME.text;
      painter.text(me ? `${member.label} (나)` : member.label, left, cursorY + unit * 0.45, { size: 0.42, weight: 700, color: nameColor });
      const tag = stale ? '끊김' : downed ? '쓰러짐' : (this.view?.attack?.target === member.id ? '노림!' : '');
      if (tag) painter.label(tag, left + innerWidth, cursorY + unit * 0.43, { align: 'right', size: 0.34, color: downed || tag === '노림!' ? THEME.danger : THEME.quiet });
      // 페달 (목표 대비)과 쌓인 높이
      const pedalColor = ratio >= 0.9 ? THEME.good : ratio >= 0.6 ? THEME.warn : THEME.danger;
      const half = (innerWidth - unit * 0.3) / 2;
      painter.bar({ x: left, y: cursorY + unit * 0.68, width: half, height: unit * 0.16 }, ratio / RAID.CADENCE_CAP, pedalColor, { ticks: [1 / RAID.CADENCE_CAP] });
      painter.bar({ x: left + half + unit * 0.3, y: cursorY + unit * 0.68, width: half, height: unit * 0.16 }, stack / 20,
        stack >= 15 ? THEME.danger : 'rgba(190,200,212,0.6)');
      cursorY += rowHeight;
    });
    if (ordered.length > fits) {
      painter.label(`외 ${ordered.length - fits + 1}명`, left, cursorY + unit * 0.3, { size: 0.36 });
      cursorY += unit * 0.6;
    }
    painter.label('페달', left, cursorY + unit * 0.1, { size: 0.3 });
    painter.label('쌓인 높이', left + innerWidth, cursorY + unit * 0.1, { size: 0.3, align: 'right' });

    // 아래: 내 페달 게이지와 블록 공급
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
RaidVariant.BOSS_CELLS = 2.4;             // 컨베이어 위 보스 막대 높이 (칸)
RaidVariant.FLUSH_SECONDS = 0.25;         // 페달 피해를 모아 보내는 간격
RaidVariant.DOWN_ROWS = 10;               // 쓰러지면 덜어내는 아래 줄
RaidVariant.DOWN_SECONDS = 5;
RaidVariant.REVIVE_ASSIST = 0.6;          // 팀 평균 페달이 목표면 이만큼 빨리 일어난다
RaidVariant.STALE_ATTACK_SECONDS = 3;     // 이보다 오래된 공격 소식은 무시
RaidVariant.END_GRACE_SECONDS = 15;
RaidVariant.FINISH_SECONDS = 5;
