// 탑 모드의 탑 (레벨): 마법사의 성까지 정해진 높이만큼 계단을 쌓아 꼭대기에 오르면 이긴다. 0 = 끝없는 탑 (꼭대기 없음, 오른 높이가 점수)
// distance: 꼭대기까지 쌓을 계단 (m = 판자). start: 처음에 물이 팀보다 몇 칸 아래인가 (끝없이 = BRIDGE.START_PLANKS). hazards: 마법사가 쓰는 위험 요소.
// peak: 꼭대기에 다다를 때 위험의 세기 (끝없이 모드 5분 = 1).
// maxTargets: 한 번에 걸리는 사람 수가 꼭대기에 가까워지며 이만큼까지 는다. 위험은 시간이 아니라 쌓은 높이를 따라 세진다 (꼭대기 앞이 가장 어렵다)
export const LEVELS = [
  { id: 1, name: '버섯 탑', distance: 10, start: 14, hazards: ['fog'], peak: 0.1, maxTargets: 1, note: '마법사가 안개만 뿌려요' },
  { id: 2, name: '덩굴 탑', distance: 18, start: 14, hazards: ['fog', 'weird'], peak: 0.5, maxTargets: 1, note: '괴상한 조각이 섞여요' },
  { id: 3, name: '바위 탑', distance: 26, start: 13, hazards: ['fog', 'weird', 'rock'], peak: 0.7, maxTargets: 1, note: '바위가 떨어져요' },
  { id: 4, name: '눈꽃 탑', distance: 34, start: 12, hazards: ['fog', 'weird', 'rock'], peak: 1, maxTargets: 2, note: '마법사가 바빠져요' },
  { id: 5, name: '마법사의 성', distance: 42, start: 12, hazards: ['fog', 'weird', 'rock'], peak: 1.2, maxTargets: 3, note: '마법사의 마지막 힘' },
];

export const levelById = (id) => LEVELS.find((level) => level.id === id) || null;

// 별: 꼭대기까지 쌓기만 해도 1개. 빨리 쌓을수록 2개, 3개
// 기준 빠르기 (계단/초): 2개 = 0.09, 3개 = 0.12 (물은 0.10 으로 차오른다. 봇 팀은 0.08 쯤)
export const STAR_SPEEDS = [0.09, 0.12];
export function starsFor(level, seconds) {
  if (!level || !(seconds > 0)) return 0;
  return 1 + STAR_SPEEDS.filter((speed) => seconds <= level.distance / speed).length;
}
export const starTimes = (level) => STAR_SPEEDS.map((speed) => Math.round(level.distance / speed));
