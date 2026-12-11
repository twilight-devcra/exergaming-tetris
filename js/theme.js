// 화면 테마. 메뉴(HTML)는 <html data-theme="..."> 로 css/themes.css 가 바꾸고,
// 게임 화면(캔버스)은 draw.js 의 색·글꼴·모양을 바꾼다.
import { setCanvasTheme } from './draw.js';

export const THEMES = [
  { id: 'broadcast', title: '기본 (방송 HUD)', note: '어두운 바탕, 깎은 모서리, 상태마다 네온 한 색.', swatches: ['#0b1016', '#22e5ff', '#b8ff3d'] },
  { id: 'pro', title: '클린 프로', note: '같은 각과 글꼴에 밝은 메뉴, 빨간 강조 하나, 빛 번짐 없음. 게임판은 어둡게.', swatches: ['#f4f4f1', '#111418', '#ff2e4d'] },
  { id: 'chunky', title: '블록 장난감', note: '굵은 테두리, 눌리는 버튼, 테두리 글자, 둥근 블록. 협동 모드에 어울려요.', swatches: ['#4aa8ff', '#ffd23f', '#3ccf4e'] },
];

export const themeById = (id) => THEMES.find((theme) => theme.id === id) || THEMES[0];

// scene: 게임 화면 바탕. 'light' = 메뉴와 같은 색 (기본), 'dark' = 어두운 장면을 가진 모드 (레이드)
export function applyTheme(id, scene = 'light') {
  const theme = themeById(id);
  document.documentElement.dataset.theme = theme.id;
  setCanvasTheme(theme.id, scene);
  return theme.id;
}
