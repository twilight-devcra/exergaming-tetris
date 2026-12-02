// 캔버스 그리기 도구와 색. 그림은 모두 코드로 그린다 (이미지 파일 없음).
import { pieceCells } from './engine.js';

// 블록 색 (이 게임만의 색. 공식 가이드라인 색 배정과 다르다)
export const PIECE_COLORS = {
  I: '#ff7a7a', // 코랄
  O: '#5ee6b0', // 민트
  T: '#6cb8ff', // 하늘
  S: '#ffd84d', // 레몬
  Z: '#b18cff', // 라벤더
  J: '#ff9f4a', // 귤
  L: '#ff7ac8', // 분홍
  G: '#6b7686', // 방해 줄
};

export const THEME = {
  background: '#141a33',
  panel: 'rgba(255, 255, 255, 0.06)',
  panelEdge: 'rgba(255, 255, 255, 0.12)',
  boardBackground: '#0d1226',
  grid: 'rgba(255, 255, 255, 0.05)',
  text: '#f4f6ff',
  quiet: '#9aa3c7',
  good: '#5ee6b0',
  warn: '#ffd84d',
  danger: '#ff6b6b',
  accent: '#6cb8ff',
};

export class Painter {
  constructor(context) {
    this.context = context;
    this.unit = 24; // 칸 크기. 글자 크기의 기준
  }

  roundRect(x, y, width, height, radius, fill, stroke = null, lineWidth = 1) {
    const context = this.context;
    context.beginPath();
    context.roundRect(x, y, width, height, Math.min(radius, width / 2, height / 2));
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

  // size 는 칸 크기에 대한 비율
  text(words, x, y, { size = 0.6, weight = 500, color = THEME.text, align = 'left', baseline = 'alphabetic' } = {}) {
    const context = this.context;
    context.font = `${weight} ${Math.round(size * this.unit)}px "Pretendard", "Noto Sans KR", "Malgun Gothic", sans-serif`;
    context.fillStyle = color;
    context.textAlign = align;
    context.textBaseline = baseline;
    context.fillText(words, x, y);
  }

  // 패널 배경과 제목. 내용이 시작하는 y 를 돌려준다
  panel(rect, title) {
    this.roundRect(rect.x, rect.y, rect.width, rect.height, this.unit * 0.4, THEME.panel, THEME.panelEdge);
    if (!title) return rect.y + this.unit * 0.5;
    this.text(title, rect.x + this.unit * 0.5, rect.y + this.unit * 0.9, { size: 0.55, weight: 700, color: THEME.quiet });
    return rect.y + this.unit * 1.4;
  }

  // 가로 막대. ticks = 표시할 위치(0~1) 목록
  bar(rect, ratio, color, { ticks = [], background = 'rgba(255,255,255,0.1)' } = {}) {
    const radius = rect.height / 2;
    this.roundRect(rect.x, rect.y, rect.width, rect.height, radius, background);
    const filled = Math.max(0, Math.min(1, ratio)) * rect.width;
    if (filled > 0) this.roundRect(rect.x, rect.y, Math.max(filled, rect.height), rect.height, radius, color);
    for (const tick of ticks) {
      const tickX = rect.x + tick * rect.width;
      this.context.fillStyle = 'rgba(255,255,255,0.75)';
      this.context.fillRect(tickX - 1, rect.y - 3, 2, rect.height + 6);
    }
  }

  // 케이던스 게이지: 0 ~ 1.6×목표. zone = [낮은 비율, 높은 비율] (목표 대비)
  gauge(rect, rpm, targetRpm, { zone = null, zoneColor = 'rgba(94,230,176,0.28)', label = true } = {}) {
    const maxRpm = targetRpm * 1.6;
    const toX = (value) => rect.x + Math.max(0, Math.min(1, value / maxRpm)) * rect.width;
    this.roundRect(rect.x, rect.y, rect.width, rect.height, rect.height / 2, 'rgba(255,255,255,0.08)');
    if (zone) {
      const zoneLeft = toX(zone[0] * targetRpm);
      this.roundRect(zoneLeft, rect.y, toX(zone[1] * targetRpm) - zoneLeft, rect.height, 4, zoneColor);
    }
    const ratio = rpm / targetRpm;
    const color = ratio >= 0.9 ? THEME.good : ratio >= 0.6 ? THEME.warn : THEME.danger;
    const fillWidth = toX(rpm) - rect.x;
    if (fillWidth > 2) this.roundRect(rect.x, rect.y + rect.height * 0.25, fillWidth, rect.height * 0.5, rect.height * 0.25, color);
    // 목표 표시
    const targetX = toX(targetRpm);
    this.context.fillStyle = THEME.text;
    this.context.fillRect(targetX - 1.5, rect.y - 4, 3, rect.height + 8);
    if (label) {
      this.text(`${Math.round(rpm)} RPM`, rect.x, rect.y + rect.height + this.unit * 0.75, { size: 0.55, weight: 700, color });
      this.text(`목표 ${Math.round(targetRpm)}`, rect.x + rect.width, rect.y + rect.height + this.unit * 0.75,
        { size: 0.45, color: THEME.quiet, align: 'right' });
    }
  }

  block(x, y, size, color, alpha = 1) {
    const context = this.context;
    context.globalAlpha = alpha;
    const inset = Math.max(1, size * 0.06);
    this.roundRect(x + inset, y + inset, size - inset * 2, size - inset * 2, size * 0.22, color);
    // 위쪽 밝은 띠 (입체감)
    context.fillStyle = 'rgba(255,255,255,0.28)';
    context.beginPath();
    context.roundRect(x + size * 0.2, y + size * 0.16, size * 0.6, size * 0.14, size * 0.07);
    context.fill();
    context.globalAlpha = 1;
  }

  // 작은 블록 하나를 (centerX, centerY) 가운데에 그린다
  piece(type, centerX, centerY, cell, alpha = 1) {
    const cells = pieceCells(type, 0);
    const xs = cells.map(([x]) => x);
    const ys = cells.map(([, y]) => y);
    const width = Math.max(...xs) - Math.min(...xs) + 1;
    const height = Math.max(...ys) - Math.min(...ys) + 1;
    const left = centerX - (width * cell) / 2 - Math.min(...xs) * cell;
    const topEdge = centerY - (height * cell) / 2 - Math.min(...ys) * cell;
    for (const [x, y] of cells) this.block(left + x * cell, topEdge + y * cell, cell, PIECE_COLORS[type], alpha);
  }
}
