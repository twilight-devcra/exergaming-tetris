// 탑 모드 그림: 마법사의 성, 탑 줄기, 계단을 오르는 팀원, 마법사(구름 위), 물보라. 블록이 아니라 도형으로 그린다.
// 모두 u (칸 크기) 단위. 테마와 상관없이 같은 색 (만화 그림책)
const C = {
  body: '#d8463b', bodyDark: '#9e2c24', trim: '#f2c14e', iron: '#2b2f3a', ironLight: '#4a5060',
  car: '#2f7dd1', carDark: '#1f5795', roof: '#3a3f4b', window: '#fff6d6', coal: '#1b1d22',
  robe: '#6b3fa0', robeDark: '#4b2a7a', skin: '#f5d0a9', beard: '#f4f1ea', star: '#ffd84a', cloud: '#5a5570', cloudLight: '#77718f',
  wood: '#b07a45', woodDark: '#7a5230', smoke: '#e9edf2',
  stone: '#4a5163', stoneLight: '#5d6578', stoneDark: '#343a49', castle: '#2e2848', castleLight: '#3d355c', roof: '#4b2a7a',
  water: '#2f7dd1', waterLight: '#8fd3ff', glow: '#ffd84a',
};
export const ART_COLORS = C;

export function rounded(context, x, y, width, height, radius, fill) {
  context.fillStyle = fill;
  context.beginPath();
  context.roundRect(x, y, width, height, Math.min(radius, width / 2, height / 2));
  context.fill();
}

// 마법사 모자 (끝이 꺾인 고깔 + 별). x, y = 챙 가운데
export function drawHat(context, x, y, u, rotation = 0) {
  context.save();
  context.translate(x, y);
  context.rotate(rotation);
  context.fillStyle = C.robeDark;
  context.beginPath();
  context.ellipse(0, 0, 0.45 * u, 0.1 * u, 0, 0, Math.PI * 2);
  context.fill();
  context.beginPath();
  context.moveTo(-0.3 * u, 0);
  context.quadraticCurveTo(-0.05 * u, -0.7 * u, 0.15 * u, -0.95 * u);
  context.lineTo(0.42 * u, -0.85 * u);
  context.quadraticCurveTo(0.1 * u, -0.6 * u, 0.3 * u, 0);
  context.fill();
  drawStar(context, 0.02 * u, -0.38 * u, 0.12 * u, C.star);
  context.restore();
}

export function drawStar(context, x, y, r, fill, stroke = null) {
  context.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const radius = i % 2 ? r * 0.45 : r;
    context.lineTo(x + Math.cos(a) * radius, y + Math.sin(a) * radius);
  }
  context.closePath();
  if (fill) {
    context.fillStyle = fill;
    context.fill();
  }
  if (stroke) {
    context.strokeStyle = stroke;
    context.lineWidth = Math.max(1.5, r * 0.12);
    context.stroke();
  }
}

// 구름 (마법사가 타는 먹구름)
export function drawCloud(context, x, y, u, alpha = 1) {
  context.save();
  context.globalAlpha *= alpha;
  for (const [dx, dy, r, light] of [[-0.6, 0.05, 0.38, 0], [0.55, 0.05, 0.4, 0], [0, -0.1, 0.5, 0], [-0.25, 0.15, 0.35, 1], [0.3, 0.18, 0.33, 1]]) {
    context.fillStyle = light ? C.cloudLight : C.cloud;
    context.beginPath();
    context.arc(x + dx * u, y + dy * u, r * u, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
}

// 마법사 (왼쪽을 본다: 보드 쪽). x = 가운데, y = 발 (구름 위). pose: idle | cast | panic | laugh.
// glow = 지팡이 끝 구슬 색 (주문을 외우는 중이면 빛난다). 지팡이 끝 위치를 돌려준다 (마법 줄을 그 점에서 긋는다)
export function drawWizard(context, { x, y, u, time = 0, pose = 'idle', glow = null, hat = true, cloud = true, spin = 0 }) {
  const bob = Math.sin(time * 2.1) * 0.08 * u;
  const shake = pose === 'panic' ? Math.sin(time * 40) * 0.05 * u : 0;
  const baseY = y + bob;
  if (cloud) drawCloud(context, x, baseY + 0.12 * u, u);
  context.save();
  context.translate(x + shake, baseY);
  if (spin) {
    context.translate(0, -1.1 * u);
    context.rotate(spin);
    context.translate(0, 1.1 * u);
  }
  // 망토
  context.fillStyle = C.robe;
  context.beginPath();
  context.moveTo(-0.5 * u, 0);
  context.lineTo(-0.22 * u, -1.15 * u);
  context.lineTo(0.22 * u, -1.15 * u);
  context.lineTo(0.5 * u, 0);
  context.closePath();
  context.fill();
  context.fillStyle = C.robeDark;
  context.fillRect(-0.5 * u, -0.12 * u, u, 0.12 * u);
  drawStar(context, 0.12 * u, -0.5 * u, 0.09 * u, C.star);
  // 얼굴, 수염
  context.fillStyle = C.skin;
  context.beginPath();
  context.arc(0, -1.3 * u, 0.22 * u, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = C.beard;
  context.beginPath();
  context.moveTo(-0.2 * u, -1.25 * u);
  context.quadraticCurveTo(0, -0.95 * u, -0.05 * u, -0.62 * u);
  context.quadraticCurveTo(0.12 * u, -0.9 * u, 0.2 * u, -1.25 * u);
  context.fill();
  // 코 (왼쪽으로)
  context.fillStyle = '#e8a77f';
  context.beginPath();
  context.arc(-0.14 * u, -1.28 * u, 0.07 * u, 0, Math.PI * 2);
  context.fill();
  // 눈과 눈썹: 화남(기본) / 놀람(panic) / 웃음(laugh)
  context.strokeStyle = C.iron;
  context.fillStyle = C.iron;
  context.lineWidth = Math.max(1.5, 0.05 * u);
  context.beginPath();
  if (pose === 'panic') {
    context.arc(-0.1 * u, -1.38 * u, 0.05 * u, 0, Math.PI * 2);
    context.moveTo(0.1 * u, -1.38 * u);
    context.arc(0.06 * u, -1.38 * u, 0.05 * u, 0, Math.PI * 2);
    context.stroke();
    context.beginPath();
    context.moveTo(-0.18 * u, -1.52 * u);
    context.lineTo(-0.04 * u, -1.56 * u);
    context.moveTo(0.02 * u, -1.56 * u);
    context.lineTo(0.14 * u, -1.52 * u);
  } else if (pose === 'laugh') {
    context.arc(-0.1 * u, -1.36 * u, 0.05 * u, Math.PI, 0);
    context.moveTo(0.11 * u, -1.36 * u);
    context.arc(0.06 * u, -1.36 * u, 0.05 * u, Math.PI, 0);
  } else {
    context.arc(-0.1 * u, -1.36 * u, 0.035 * u, 0, Math.PI * 2);
    context.fill();
    context.beginPath();
    context.arc(0.06 * u, -1.36 * u, 0.035 * u, 0, Math.PI * 2);
    context.fill();
    context.beginPath();
    context.moveTo(-0.2 * u, -1.5 * u);
    context.lineTo(-0.04 * u, -1.43 * u);
    context.moveTo(0.02 * u, -1.43 * u);
    context.lineTo(0.16 * u, -1.5 * u);
  }
  context.stroke();
  if (hat) drawHat(context, 0, -1.48 * u, u, pose === 'panic' ? Math.sin(time * 30) * 0.1 : 0);
  // 팔과 지팡이
  let tip;
  context.strokeStyle = C.woodDark;
  context.lineWidth = Math.max(2, 0.07 * u);
  context.lineCap = 'round';
  if (pose === 'cast') {
    // 지팡이를 앞(왼쪽 아래, 보드 쪽)으로 내민다
    const sway = Math.sin(time * 10) * 0.05 * u;
    tip = [-1.05 * u, -1.55 * u + sway];
    context.beginPath();
    context.moveTo(-0.15 * u, -0.85 * u);
    context.lineTo(tip[0], tip[1]);
    context.stroke();
  } else if (pose === 'panic') {
    tip = [0.55 * u, -2.0 * u];
    context.beginPath();
    context.moveTo(0.2 * u, -0.9 * u);
    context.lineTo(tip[0], tip[1]);
    context.moveTo(-0.2 * u, -0.9 * u);
    context.lineTo(-0.45 * u, -1.7 * u);
    context.stroke();
    // 땀방울
    context.fillStyle = '#8fd3ff';
    for (const [dx, dy] of [[0.3, -1.6], [-0.32, -1.55]]) {
      const drip = ((time * 1.5) % 1) * 0.3 * u;
      context.beginPath();
      context.arc(dx * u, dy * u + drip, 0.05 * u, 0, Math.PI * 2);
      context.fill();
    }
  } else {
    tip = [0.45 * u, -1.75 * u];
    context.beginPath();
    context.moveTo(0.45 * u, -0.05 * u);
    context.lineTo(tip[0], tip[1]);
    context.stroke();
  }
  // 구슬
  context.fillStyle = glow || '#b99cff';
  if (glow) {
    context.shadowColor = glow;
    context.shadowBlur = 0.6 * u * (0.7 + 0.3 * Math.sin(time * 12));
  }
  context.beginPath();
  context.arc(tip[0], tip[1], 0.12 * u, 0, Math.PI * 2);
  context.fill();
  context.shadowBlur = 0;
  context.restore();
  if (spin) return null;
  return [x + shake + tip[0], baseY + tip[1]];
}

// 말풍선 (마법사 대사). x, y = 꼬리 끝
export function drawBubble(painter, x, y, text, u, alpha = 1) {
  const context = painter.context;
  context.save();
  context.globalAlpha *= alpha;
  context.font = `700 ${Math.round(0.36 * u)}px sans-serif`;
  const width = context.measureText(text).width + 0.5 * u;
  const height = 0.6 * u;
  const left = x - width + 0.3 * u;
  const top = y - height - 0.25 * u;
  context.fillStyle = '#ffffff';
  context.beginPath();
  context.roundRect(left, top, width, height, 0.2 * u);
  context.moveTo(x - 0.1 * u, top + height);
  context.lineTo(x + 0.1 * u, y);
  context.lineTo(x - 0.35 * u, top + height);
  context.fill();
  painter.text(text, left + width / 2, top + height * 0.72, { size: 0.36, weight: 700, hud: true, align: 'center', color: C.robeDark });
  context.restore();
}

// 계단을 오르는 팀원 한 명: 몸(그 사람 색) + 얼굴 + 다리. x = 가운데, y = 발.
// mood: walk (걷는다) | wait (계단 끝에서 팔을 흔든다) | swim (물에 떠서 허우적) | cheer (두 팔 들고 뛴다). me = 노란 테두리
export function drawClimber(context, { x, y, u, color, time = 0, mood = 'walk', me = false, phase = 0, hat = false }) {
  const t = time * 8 + phase;
  const hop = mood === 'cheer' ? Math.abs(Math.sin(t * 0.9)) * 0.35 * u : mood === 'swim' ? Math.sin(t * 0.5) * 0.06 * u : 0;
  context.save();
  context.translate(x, y - hop);
  context.lineCap = 'round';
  // 다리
  if (mood !== 'swim') {
    const stride = mood === 'walk' ? Math.sin(t) * 0.18 * u : 0;
    context.strokeStyle = C.iron;
    context.lineWidth = Math.max(1.5, 0.08 * u);
    context.beginPath();
    context.moveTo(-0.06 * u, -0.28 * u);
    context.lineTo(-0.06 * u + stride, 0);
    context.moveTo(0.06 * u, -0.28 * u);
    context.lineTo(0.06 * u - stride, 0);
    context.stroke();
  }
  // 몸
  rounded(context, -0.17 * u, -0.66 * u, 0.34 * u, 0.42 * u, 0.12 * u, color);
  if (me) {
    context.strokeStyle = C.glow;
    context.lineWidth = Math.max(1.5, 0.05 * u);
    context.beginPath();
    context.roundRect(-0.17 * u, -0.66 * u, 0.34 * u, 0.42 * u, 0.12 * u);
    context.stroke();
  }
  // 팔
  context.strokeStyle = color;
  context.lineWidth = Math.max(2, 0.09 * u);
  context.beginPath();
  if (mood === 'wait' || mood === 'cheer' || mood === 'swim') {
    const wave = Math.sin(t * 1.5) * 0.12 * u;
    context.moveTo(-0.15 * u, -0.56 * u);
    context.lineTo(-0.3 * u + wave, -0.95 * u);
    context.moveTo(0.15 * u, -0.56 * u);
    context.lineTo(0.3 * u - wave, -0.95 * u);
  } else {
    const swing = Math.sin(t) * 0.12 * u;
    context.moveTo(-0.15 * u, -0.56 * u);
    context.lineTo(-0.2 * u - swing, -0.32 * u);
    context.moveTo(0.15 * u, -0.56 * u);
    context.lineTo(0.2 * u + swing, -0.32 * u);
  }
  context.stroke();
  // 머리
  context.fillStyle = C.skin;
  context.beginPath();
  context.arc(0, -0.84 * u, 0.17 * u, 0, Math.PI * 2);
  context.fill();
  context.fillStyle = color;
  context.beginPath();
  context.arc(0, -0.88 * u, 0.17 * u, Math.PI, 0);
  context.fill();
  context.fillStyle = C.iron;
  context.beginPath();
  context.arc(-0.06 * u, -0.82 * u, 0.025 * u, 0, Math.PI * 2);
  context.arc(0.06 * u, -0.82 * u, 0.025 * u, 0, Math.PI * 2);
  context.fill();
  if (hat) drawHat(context, 0, -0.98 * u, u * 0.55, -0.2);
  context.restore();
}

// 마법사의 성: 떠 있는 섬 위 성채 + 탑 둘 + 창 불빛. x = 가운데, baseY = 발코니(마지막 계단이 닿는 곳) 높이, width = 섬 폭
export function drawCastle(context, { x, baseY, u, width }) {
  const left = x - width / 2;
  // 섬 밑동
  context.fillStyle = C.stoneDark;
  context.beginPath();
  context.moveTo(left, baseY);
  context.lineTo(left + width, baseY);
  context.lineTo(x + width * 0.15, baseY + 1.1 * u);
  context.lineTo(x - width * 0.2, baseY + 0.8 * u);
  context.closePath();
  context.fill();
  // 발코니 (계단이 닿는 바닥)
  rounded(context, left, baseY - 0.22 * u, width, 0.3 * u, 0.08 * u, C.stoneLight);
  // 성채
  const keepLeft = x - width * 0.05;
  const keepWidth = width * 0.45;
  context.fillStyle = C.castle;
  context.fillRect(keepLeft, baseY - 2.3 * u, keepWidth, 2.1 * u);
  for (let i = 0; i < 4; i++) context.fillRect(keepLeft + i * keepWidth / 3.5, baseY - 2.55 * u, keepWidth / 7, 0.3 * u);
  // 탑 둘 (뾰족 지붕)
  for (const [tx, height] of [[keepLeft - 0.1 * u, 3.4], [keepLeft + keepWidth - 0.5 * u, 3.9]]) {
    context.fillStyle = C.castleLight;
    context.fillRect(tx, baseY - height * u, 0.6 * u, height * u - 0.2 * u);
    context.fillStyle = C.roof;
    context.beginPath();
    context.moveTo(tx - 0.12 * u, baseY - height * u);
    context.lineTo(tx + 0.3 * u, baseY - (height + 0.9) * u);
    context.lineTo(tx + 0.72 * u, baseY - height * u);
    context.fill();
    context.fillStyle = C.glow;
    context.fillRect(tx + 0.2 * u, baseY - (height - 0.6) * u, 0.2 * u, 0.3 * u);
  }
  // 문
  context.fillStyle = C.glow;
  context.globalAlpha *= 0.55;
  context.beginPath();
  context.roundRect(keepLeft + keepWidth * 0.38, baseY - 1.05 * u, keepWidth * 0.24, 0.85 * u, [0.3 * u, 0.3 * u, 0, 0]);
  context.fill();
  context.globalAlpha /= 0.55;
}

// 물보라 (마법사가 물에 빠질 때). p = 0~1
export function drawSplash(context, x, y, u, p) {
  context.save();
  context.globalAlpha *= 1 - p;
  context.fillStyle = C.waterLight;
  for (let i = 0; i < 9; i++) {
    const a = Math.PI + (i / 8) * Math.PI;
    const r = p * 1.6 * u;
    context.beginPath();
    context.arc(x + Math.cos(a) * r, y + Math.sin(a) * r * 1.3 + p * p * 1.5 * u, 0.12 * u * (1 - p * 0.5), 0, Math.PI * 2);
    context.fill();
  }
  context.strokeStyle = C.waterLight;
  context.lineWidth = 2;
  context.beginPath();
  context.ellipse(x, y, p * 1.4 * u, p * 0.3 * u, 0, 0, Math.PI * 2);
  context.stroke();
  context.restore();
}
