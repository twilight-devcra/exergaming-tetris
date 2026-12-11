// 캔버스 그리기 도구와 색. 그림은 모두 코드로 그린다 (이미지 파일 없음).
// 기본 스타일: e스포츠 HUD. 어두운 바탕, 모서리를 깎은 패널, 가는 선, 상태마다 네온 색 하나.
// 다른 화면 테마 (클린 프로, 블록 장난감) 는 setCanvasTheme 이 아래 값과 모양을 바꾼다.
import { pieceCells } from './engine.js';

// 블록 색 (이 게임만의 색. 공식 가이드라인 색 배정과 다르다)
export const PIECE_COLORS = {
  I: '#22d8ff', // 시안
  O: '#ffc93c', // 앰버
  T: '#a66bff', // 바이올렛
  S: '#8cf23a', // 라임
  Z: '#ff3b5c', // 레드
  J: '#3d7bff', // 블루
  L: '#ff8a3d', // 오렌지
  G: '#3a4552', // 방해 줄
  B: '#4a2c2c', // 폭탄 칸 (레이드: 위에 폭탄을 그린다)
};

export const THEME = {
  background: '#0b1016',
  panel: 'rgba(16, 24, 34, 0.97)',
  panelEdge: 'rgba(255, 255, 255, 0.12)',
  boardBackground: '#080c11',
  grid: 'rgba(255, 255, 255, 0.045)',
  text: '#ece8e1',
  quiet: '#7b8794',
  good: '#b8ff3d',   // 부스트·성공
  warn: '#ffb020',   // 주의
  danger: '#ff3b5c', // 위험
  accent: '#22e5ff', // 기본 강조
};

// 라틴 글자·숫자는 Chakra Petch, 한글은 Noto Sans KR 로 넘어간다
const HUD_FONT = '"Chakra Petch", "Noto Sans KR", "Pretendard", "Malgun Gothic", sans-serif';
const BODY_FONT = '"Noto Sans KR", "Pretendard", "Malgun Gothic", sans-serif';
const TOY_FONT = '"Jua", "Noto Sans KR", "Pretendard", "Malgun Gothic", sans-serif';
export const FONTS = { hud: HUD_FONT, body: BODY_FONT };

// 그리는 모양. shape: chamfer (두 모서리를 깎음) | sharp (오른쪽 아래만 깎음) | round (둥근 모서리 + 굵은 테두리)
// block: bevel (깎은 면) | flat (평평 + 윗줄) | toy (둥근 플라스틱 + 테두리). glow: 글자 빛 번짐. ink: 테두리·글자 외곽선 색 (없으면 안 그림)
export const LOOK = { shape: 'chamfer', block: 'bevel', glow: true, ink: null, italic: true };

// 화면 테마 (js/theme.js 가 고른다). 기본 = 방송 HUD (위 값). 게임판 둘레는 어느 테마나 어둡게 둔다:
// 모드 파일들이 흰 글씨를 직접 쓰기 때문
const BASE = { theme: { ...THEME }, pieces: { ...PIECE_COLORS }, fonts: { ...FONTS }, look: { ...LOOK } };
const CANVAS_THEMES = {
  broadcast: {},
  // 클린 프로: 짙은 회색, 빨간 강조 하나, 빛 번짐 없음, 평평한 블록
  pro: {
    theme: { background: '#121417', panel: 'rgba(26, 29, 34, 0.97)', panelEdge: 'rgba(255, 255, 255, 0.10)', boardBackground: '#0c0e11',
      grid: 'rgba(255, 255, 255, 0.04)', text: '#f2f2ee', quiet: '#8a919c', good: '#2fd47a', warn: '#ffb020', danger: '#ff2e4d', accent: '#ff2e4d' },
    pieces: { I: '#2bb8e8', O: '#ffbf1f', T: '#9b5cf6', S: '#22c55e', Z: '#f43f5e', J: '#2e7cf6', L: '#ff8a3d' },
    look: { shape: 'sharp', block: 'flat', glow: false },
  },
  // 블록 장난감: 파란 하늘, 남색 패널, 굵은 테두리, 테두리 글자, 둥근 플라스틱 블록
  chunky: {
    theme: { background: '#2f7fe0', panel: '#24365a', panelEdge: '#1b2433', boardBackground: '#1f2b44',
      grid: 'rgba(255, 255, 255, 0.05)', text: '#ffffff', quiet: '#b9c6dd', good: '#5fe36d', warn: '#ffd23f', danger: '#ff5a5f', accent: '#ffd23f' },
    pieces: { I: '#34c7ff', O: '#ffd23f', T: '#b46bff', S: '#5fdc4a', Z: '#ff4f5e', J: '#3f7bff', L: '#ff9a2e' },
    fonts: { hud: TOY_FONT, body: TOY_FONT },
    look: { shape: 'round', block: 'toy', glow: false, ink: '#1b2433', italic: false },
  },
};

// THEME·PIECE_COLORS·FONTS·LOOK 을 제자리에서 바꾼다 (가져다 쓰는 곳은 그대로 새 값을 본다)
export function setCanvasTheme(id) {
  const chosen = CANVAS_THEMES[id] || CANVAS_THEMES.broadcast;
  Object.assign(THEME, BASE.theme, chosen.theme);
  Object.assign(PIECE_COLORS, BASE.pieces, chosen.pieces);
  Object.assign(FONTS, BASE.fonts, chosen.fonts);
  Object.assign(LOOK, BASE.look, chosen.look);
}

// #rrggbb 를 밝게(+) 또는 어둡게(-)
export function shade(hex, amount) {
  const value = parseInt(hex.slice(1), 16);
  const channels = [value >> 16, (value >> 8) & 255, value & 255].map((channel) =>
    Math.round(amount >= 0 ? channel + (255 - channel) * amount : channel * (1 + amount)));
  return `rgb(${channels.join(',')})`;
}

export function withAlpha(hex, alpha) {
  const value = parseInt(hex.slice(1), 16);
  return `rgba(${value >> 16},${(value >> 8) & 255},${value & 255},${alpha})`;
}

export class Painter {
  constructor(context) {
    this.context = context;
    this.unit = 24; // 칸 크기. 글자 크기의 기준
    this.time = 0;  // 깜빡임 등 그림용 시계 (renderer 가 올린다)
  }

  roundRect(x, y, width, height, radius, fill, stroke = null, lineWidth = 1) {
    const context = this.context;
    context.beginPath();
    context.roundRect(x, y, width, height, Math.max(0, Math.min(radius, width / 2, height / 2)));
    if (fill) {
      context.fillStyle = fill;
      context.fill();
    }
    if (stroke) {
      context.strokeStyle = stroke;
      context.lineWidth = lineWidth;
      context.stroke();
    }
  }

  // 왼쪽 위·오른쪽 아래 모서리를 깎은 사각형 (테마에 따라 오른쪽 아래만 깎거나, 둥근 모서리 + 굵은 테두리)
  chamfer(x, y, width, height, cut, fill, stroke = null, lineWidth = 1) {
    const context = this.context;
    if (LOOK.shape === 'round') {
      this.roundRect(x, y, width, height, cut * 1.2, fill, stroke && (LOOK.ink || stroke), stroke ? Math.max(lineWidth, 2) : lineWidth);
      return;
    }
    cut = Math.min(cut, width / 2, height / 2);
    context.beginPath();
    if (LOOK.shape === 'sharp') {
      context.moveTo(x, y);
    } else {
      context.moveTo(x + cut, y);
    }
    context.lineTo(x + width, y);
    context.lineTo(x + width, y + height - cut);
    context.lineTo(x + width - cut, y + height);
    context.lineTo(x, y + height);
    if (LOOK.shape !== 'sharp') context.lineTo(x, y + cut);
    context.closePath();
    if (fill) {
      context.fillStyle = fill;
      context.fill();
    }
    if (stroke) {
      context.strokeStyle = stroke;
      context.lineWidth = lineWidth;
      context.stroke();
    }
  }

  // 기울어진 띠 (평행사변형). 알림·콜아웃 바탕
  slant(x, y, width, height, fill, skew = 0.35) {
    const context = this.context;
    if (LOOK.shape === 'round') {
      this.roundRect(x, y, width, height, height * 0.3, fill, LOOK.ink, Math.max(2, height * 0.06));
      return;
    }
    const offset = height * skew;
    context.beginPath();
    context.moveTo(x + offset, y);
    context.lineTo(x + width + offset, y);
    context.lineTo(x + width - offset, y + height);
    context.lineTo(x - offset, y + height);
    context.closePath();
    context.fillStyle = fill;
    context.fill();
  }

  // size 는 칸 크기에 대한 비율. hud = 숫자·영문 글꼴, italic = 기울임, spacing = 자간(칸 비율)
  text(words, x, y, { size = 0.6, weight = 600, color = THEME.text, align = 'left', baseline = 'alphabetic',
    hud = false, italic = false, spacing = 0, display = false, glow = null } = {}) {
    const context = this.context;
    if (display) {
      hud = true;
      italic = true;
      weight = 700;
    }
    if (!LOOK.italic) italic = false;
    context.font = `${italic ? 'italic ' : ''}${weight} ${Math.round(size * this.unit)}px ${hud ? FONTS.hud : FONTS.body}`;
    context.textAlign = align;
    context.textBaseline = baseline;
    context.letterSpacing = `${(spacing * this.unit).toFixed(1)}px`;
    if (glow && LOOK.glow) {
      context.shadowColor = glow;
      context.shadowBlur = this.unit * 0.5;
    }
    // 블록 장난감: 큰 글자는 굵은 외곽선을 먼저 그린다
    if (LOOK.ink && (display || size >= 0.55)) {
      context.lineJoin = 'round';
      context.strokeStyle = LOOK.ink;
      context.lineWidth = Math.max(2, size * this.unit * 0.22);
      context.strokeText(words, x, y);
    }
    context.fillStyle = color;
    context.fillText(words, x, y);
    context.shadowBlur = 0;
    context.letterSpacing = '0px';
  }

  // 작은 대문자 라벨 (SCORE, NEXT ...)
  label(words, x, y, { color = THEME.quiet, align = 'left', size = 0.42 } = {}) {
    this.text(words, x, y, { size, weight: 600, color, align, hud: true, spacing: 0.08 });
  }

  // 패널 배경과 제목. 내용이 시작하는 y 를 돌려준다
  panel(rect, title, { accent = THEME.accent } = {}) {
    const unit = this.unit;
    const cut = unit * 0.45;
    if (LOOK.shape === 'round') {
      // 둥근 판 + 아래 진한 띠 (눌리기 전 버튼처럼), 강조색은 제목 글자에
      this.roundRect(rect.x, rect.y + unit * 0.16, rect.width, rect.height, unit * 0.5, LOOK.ink);
      this.roundRect(rect.x, rect.y, rect.width, rect.height, unit * 0.5, THEME.panel, LOOK.ink, Math.max(2, unit * 0.1));
    } else {
      this.chamfer(rect.x, rect.y, rect.width, rect.height, cut, THEME.panel, THEME.panelEdge, 1);
      // 강조 막대: 기본은 왼쪽 세로, 클린 프로는 위쪽 가로 탭
      this.context.fillStyle = accent;
      if (LOOK.shape === 'sharp') this.context.fillRect(rect.x, rect.y, unit * 1.6, 3);
      else this.context.fillRect(rect.x, rect.y + cut + unit * 0.1, 2.5, unit * 0.9);
    }
    if (!title) return rect.y + unit * 0.5;
    this.label(title, rect.x + unit * 0.5, rect.y + unit * 0.85, { color: LOOK.shape === 'round' ? accent : THEME.quiet, size: 0.45 });
    // 제목 밑 가는 선
    this.context.fillStyle = 'rgba(255,255,255,0.07)';
    this.context.fillRect(rect.x + unit * 0.5, rect.y + unit * 1.1, rect.width - unit, 1);
    return rect.y + unit * 1.45;
  }

  // 가로 막대 (각진 끝). ticks = 표시할 위치(0~1) 목록
  bar(rect, ratio, color, { ticks = [], background = 'rgba(255,255,255,0.07)' } = {}) {
    const context = this.context;
    const filled = Math.max(0, Math.min(1, ratio)) * rect.width;
    if (LOOK.shape === 'round') {
      // 알약 모양 막대 + 윗줄 하이라이트 + 굵은 테두리
      const radius = rect.height / 2;
      this.roundRect(rect.x, rect.y, rect.width, rect.height, radius, background);
      if (filled > 0) {
        this.roundRect(rect.x, rect.y, Math.max(filled, rect.height), rect.height, radius, color);
        context.fillStyle = 'rgba(255,255,255,0.4)';
        context.fillRect(rect.x + radius * 0.6, rect.y + rect.height * 0.18, Math.max(0, filled - radius * 1.2), Math.max(1, rect.height * 0.18));
      }
      this.roundRect(rect.x, rect.y, rect.width, rect.height, radius, null, LOOK.ink, 2);
      for (const tick of ticks) {
        context.fillStyle = LOOK.ink;
        context.fillRect(rect.x + tick * rect.width - 1.5, rect.y - 3, 3, rect.height + 6);
      }
      return;
    }
    context.fillStyle = background;
    context.fillRect(rect.x, rect.y, rect.width, rect.height);
    if (filled > 0) {
      context.fillStyle = color;
      context.fillRect(rect.x, rect.y, filled, rect.height);
      context.fillStyle = 'rgba(255,255,255,0.35)';
      context.fillRect(rect.x, rect.y, filled, Math.max(1, rect.height * 0.2));
      // 끝에 밝은 머리
      context.fillStyle = '#ffffff';
      context.fillRect(rect.x + filled - 2, rect.y, 2, rect.height);
    }
    for (const tick of ticks) {
      context.fillStyle = 'rgba(255,255,255,0.8)';
      context.fillRect(rect.x + tick * rect.width - 1, rect.y - 3, 2, rect.height + 6);
    }
  }

  // 케이던스 게이지: 칸으로 나뉜 막대, 0 ~ 1.6×목표. zone = [낮은 비율, 높은 비율] (목표 대비)
  gauge(rect, rpm, targetRpm, { zone = null, zoneColor = 'rgba(184,255,61,0.25)', label = true } = {}) {
    const context = this.context;
    const maxRpm = targetRpm * 1.6;
    const segments = 16;
    const gap = Math.max(1.5, rect.width * 0.008);
    const segmentWidth = (rect.width - gap * (segments - 1)) / segments;
    const ratio = rpm / targetRpm;
    const color = ratio >= 0.9 ? THEME.good : ratio >= 0.6 ? THEME.warn : THEME.danger;
    const lit = Math.max(0, Math.min(1, rpm / maxRpm)) * segments;
    if (zone) {
      const zoneLeft = rect.x + (zone[0] / 1.6) * rect.width;
      const zoneRight = rect.x + (Math.min(zone[1], 1.6) / 1.6) * rect.width;
      context.fillStyle = zoneColor;
      context.fillRect(zoneLeft, rect.y - 3, zoneRight - zoneLeft, rect.height + 6);
    }
    for (let segment = 0; segment < segments; segment++) {
      const x = rect.x + segment * (segmentWidth + gap);
      const amount = Math.max(0, Math.min(1, lit - segment));
      context.fillStyle = 'rgba(255,255,255,0.07)';
      context.fillRect(x, rect.y, segmentWidth, rect.height);
      if (amount > 0) {
        context.globalAlpha = 0.35 + amount * 0.65;
        context.fillStyle = color;
        context.fillRect(x, rect.y, segmentWidth, rect.height);
        context.globalAlpha = 1;
      }
    }
    // 목표 표시: 위아래 작은 삼각형
    const targetX = rect.x + (1 / 1.6) * rect.width;
    context.fillStyle = THEME.text;
    for (const [y, direction] of [[rect.y - 2, -1], [rect.y + rect.height + 2, 1]]) {
      context.beginPath();
      context.moveTo(targetX, y);
      context.lineTo(targetX - 4, y + direction * 6);
      context.lineTo(targetX + 4, y + direction * 6);
      context.fill();
    }
    if (label) {
      this.text(`${Math.round(rpm)}`, rect.x, rect.y + rect.height + this.unit * 0.95, { size: 0.85, hud: true, weight: 700, color });
      context.font = `700 ${Math.round(0.85 * this.unit)}px ${FONTS.hud}`;
      const numberWidth = context.measureText(`${Math.round(rpm)}`).width;
      this.label('페달 속도', rect.x + numberWidth + this.unit * 0.15, rect.y + rect.height + this.unit * 0.95, { color });
      this.label(`목표 ${Math.round(targetRpm)}`, rect.x + rect.width, rect.y + rect.height + this.unit * 0.95, { align: 'right' });
    }
  }

  // 블록 한 칸: 평평한 면 + 위·왼쪽 밝은 모서리 + 아래·오른쪽 어두운 모서리 + 안쪽 사각
  block(x, y, size, color, alpha = 1) {
    const context = this.context;
    context.globalAlpha = alpha;
    const inset = Math.max(1, size * 0.04);
    const bevel = Math.max(1.5, size * 0.12);
    const left = x + inset;
    const top = y + inset;
    const side = size - inset * 2;
    if (LOOK.block === 'flat') {
      // 클린 프로: 평평한 면 + 위쪽 밝은 줄 하나
      context.fillStyle = color;
      context.fillRect(left, top, side, side);
      context.fillStyle = 'rgba(255,255,255,0.28)';
      context.fillRect(left, top, side, Math.max(1, size * 0.08));
      context.globalAlpha = 1;
      return;
    }
    if (LOOK.block === 'toy') {
      // 블록 장난감: 둥근 플라스틱 칸 (위 밝은 띠, 아래 어두운 띠, 굵은 테두리)
      const radius = size * 0.18;
      const band = Math.max(1.5, size * 0.14);
      this.roundRect(left, top, side, side, radius, color);
      context.save();
      context.beginPath();
      context.roundRect(left, top, side, side, radius);
      context.clip();
      context.fillStyle = 'rgba(255,255,255,0.45)';
      context.fillRect(left, top, side, band);
      context.fillStyle = 'rgba(0,0,0,0.25)';
      context.fillRect(left, top + side - band, side, band);
      context.restore();
      this.roundRect(left, top, side, side, radius, null, LOOK.ink, Math.max(1, size * 0.07));
      context.globalAlpha = 1;
      return;
    }
    context.fillStyle = color;
    context.fillRect(left, top, side, side);
    context.fillStyle = 'rgba(255,255,255,0.4)';
    context.beginPath();
    context.moveTo(left, top);
    context.lineTo(left + side, top);
    context.lineTo(left + side - bevel, top + bevel);
    context.lineTo(left + bevel, top + bevel);
    context.lineTo(left + bevel, top + side - bevel);
    context.lineTo(left, top + side);
    context.fill();
    context.fillStyle = 'rgba(0,0,0,0.35)';
    context.beginPath();
    context.moveTo(left + side, top);
    context.lineTo(left + side, top + side);
    context.lineTo(left, top + side);
    context.lineTo(left + bevel, top + side - bevel);
    context.lineTo(left + side - bevel, top + side - bevel);
    context.lineTo(left + side - bevel, top + bevel);
    context.fill();
    context.strokeStyle = 'rgba(255,255,255,0.18)';
    context.lineWidth = 1;
    context.strokeRect(left + bevel + side * 0.12 + 0.5, top + bevel + side * 0.12 + 0.5, side - (bevel + side * 0.12) * 2 - 1, side - (bevel + side * 0.12) * 2 - 1);
    context.globalAlpha = 1;
  }

  // 작은 블록 하나를 (centerX, centerY) 가운데에 그린다
  // color: 블록 종류 색 대신 쓸 색 (다리 모드: 사람마다 한 색)
  piece(type, centerX, centerY, cell, alpha = 1, color = PIECE_COLORS[type]) {
    const cells = pieceCells(type, 0);
    const xs = cells.map(([x]) => x);
    const ys = cells.map(([, y]) => y);
    const width = Math.max(...xs) - Math.min(...xs) + 1;
    const height = Math.max(...ys) - Math.min(...ys) + 1;
    const left = centerX - (width * cell) / 2 - Math.min(...xs) * cell;
    const topEdge = centerY - (height * cell) / 2 - Math.min(...ys) * cell;
    for (const [x, y] of cells) this.block(left + x * cell, topEdge + y * cell, cell, color, alpha);
  }
}
