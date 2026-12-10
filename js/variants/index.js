import { RaceSupply } from './v3r-race.js';
import { RaidVariant } from './v6-raid.js';

// 고를 수 있는 모드: 레이스(V3r)와 레이드(V6e). V3·V3c 는 둘의 바탕 규칙(블록 공급, 컨베이어)으로만 남는다.
export const VARIANTS = [RaceSupply, RaidVariant];
export const variantById = (id) => VARIANTS.find((variant) => variant.id === id) || VARIANTS[0];
