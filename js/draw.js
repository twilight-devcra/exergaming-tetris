// 캔버스 그리기 도구와 색. 그림은 모두 코드로 그린다 (이미지 파일 없음).
// 스타일: e스포츠 HUD. 어두운 바탕, 모서리를 깎은 패널, 가는 선, 상태마다 네온 색 하나.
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

  // 왼쪽 위·오른쪽 아래 모서리를 깎은 사각형
  chamfer(x, y, width, height, cut, fill, stroke = null, lineWidth = 1) {
    const context = this.context;
    cut = Math.min(cut, width / 2, height / 2);
    context.beginPath();
    context.moveTo(x + cut, y);
    context.lineTo(x + width, y);
    context.lineTo(x + width, y + height - cut);
    context.lineTo(x + width - cut, y + height);
    context.lineTo(x, y + height);
    context.lineTo(x, y + cut);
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
    context.font = `${italic ? 'italic ' : ''}${weight} ${Math.round(size * this.unit)}px ${hud ? HUD_FONT : BODY_FONT}`;
    context.textAlign = align;
    context.textBaseline = baseline;
    context.letterSpacing = `${(spacing * this.unit).toFixed(1)}px`;
    if (glow) {
      context.shadowColor = glow;
      context.shadowBlur = this.unit * 0.5;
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
    this.chamfer(rect.x, rect.y, rect.width, rect.height, cut, THEME.panel, THEME.panelEdge, 1);
    // 왼쪽 강조 막대
    this.context.fillStyle = accent;
    this.context.fillRect(rect.x, rect.y + cut + unit * 0.1, 2.5, unit * 0.9);
    if (!title) return rect.y + unit * 0.5;
    this.label(title, rect.x + unit * 0.5, rect.y + unit * 0.85, { color: THEME.quiet, size: 0.45 });
    // 제목 밑 가는 선
    this.context.fillStyle = 'rgba(255,255,255,0.07)';
    this.context.fillRect(rect.x + unit * 0.5, rect.y + unit * 1.1, rect.width - unit, 1);
    return rect.y + unit * 1.45;
  }

  // 가로 막대 (각진 끝). ticks = 표시할 위치(0~1) 목록
  bar(rect, ratio, color, { ticks = [], background = 'rgba(255,255,255,0.07)' } = {}) {
    const context = this.context;
    context.fillStyle = background;
    context.fillRect(rect.x, rect.y, rect.width, rect.height);
    const filled = Math.max(0, Math.min(1, ratio)) * rect.width;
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
      context.font = `700 ${Math.round(0.85 * this.unit)}px ${HUD_FONT}`;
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
