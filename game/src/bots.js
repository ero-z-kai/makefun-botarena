import { COST_PER_UNIT, makeRandom } from './core.js';

function costOf(state) {
  return state.size * COST_PER_UNIT;
}

function canServe(state) {
  return state.capacityLeft >= state.size && state.priceCeiling > costOf(state);
}

function buildBot(id, name, version, style, decideBid) {
  return Object.freeze({ id, name, version, style, decideBid });
}

/** Smallest valid bid: a fast, low-margin volume strategy. */
export const sprintV1 = buildBot('sprint-v1', 'Sprint', '1.0', 'Cost + 1 · high volume', (state) => {
  if (!canServe(state)) return null;
  return costOf(state) + 1;
});

/** A revised Sprint policy used by the version lab. */
export const sprintV2 = buildBot('sprint-v2', 'Sprint', '1.1', 'Cost + 18% of spread', (state) => {
  if (!canServe(state)) return null;
  const spread = state.priceCeiling - costOf(state);
  return Math.min(state.priceCeiling, costOf(state) + Math.max(1, Math.floor(spread * 0.18)));
});

/** Protects margin by asking close to the order's full price ceiling. */
export const marge = buildBot('marge', 'Marge', '1.0', 'Ceiling · high margin', (state) => {
  if (!canServe(state)) return null;
  return state.priceCeiling;
});

/** Reserves capacity for the remaining orders and adjusts its margin under pressure. */
export const taktik = buildBot('taktik', 'Taktik', '2.2', 'Adaptive · capacity aware', (state) => {
  if (!canServe(state)) return null;
  const cost = costOf(state);
  const slackAfter = state.capacityLeft - state.size;
  const capacityPressure = state.capacityLeft <= 7 ? 4 : state.capacityLeft <= 12 ? 2 : 0;
  const lateOrder = state.remainingOrders <= 5 ? 2 : 0;
  const largeOrder = state.size >= 4 && state.remainingOrders > 10 ? 1 : 0;
  return Math.min(state.priceCeiling, cost + 2 + capacityPressure + lateOrder + largeOrder + (slackAfter < 3 ? 1 : 0));
});

/** Seeded pseudo-random bid, keyed by the visible seed and this exact turn. */
export const zufallFix = buildBot('zufall-fix', 'Zufall-fix', '1.4', 'Seeded · reproducible', (state) => {
  if (!canServe(state)) return null;
  const low = costOf(state) + 1;
  const span = state.priceCeiling - low + 1;
  const random = makeRandom(`${state.seed}|${state.botId}|${state.leg}|${state.orderIndex}`);
  return low + Math.floor(random() * span);
});

/** A balanced courier that prices in the middle of each order's available spread. */
export const courier = buildBot('courier', 'Courier', '1.3', 'Mid-spread · steady', (state) => {
  if (!canServe(state)) return null;
  const cost = costOf(state);
  const spread = state.priceCeiling - cost;
  const capacityRatio = state.capacityLeft / 24;
  const reserve = capacityRatio < 0.3 ? 0.55 : 0.38;
  return Math.min(state.priceCeiling, cost + Math.max(1, Math.floor(spread * reserve)));
});

export const BUILT_IN_BOTS = Object.freeze([sprintV1, marge, taktik, zufallFix, courier]);
export const VERSION_CANDIDATES = Object.freeze([sprintV1, sprintV2]);
export const BOT_BY_ID = new Map([...BUILT_IN_BOTS, sprintV2].map((bot) => [bot.id, bot]));
