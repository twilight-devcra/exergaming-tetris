import { PedalGravity } from './v1-gravity.js';
import { PowerMeter } from './v2-power.js';
import { PieceSupply } from './v3-supply.js';
import { IntervalZones } from './v4-zones.js';
import { RideAndBuild } from './v5-ride-build.js';

export const VARIANTS = [PedalGravity, PowerMeter, PieceSupply, IntervalZones, RideAndBuild];
export const variantById = (id) => VARIANTS.find((variant) => variant.id === id) || VARIANTS[0];
