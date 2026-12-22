import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COST_PER_UNIT,
  ORDER_COUNT,
  STARTING_CAPACITY,
  compareVersions,
  exportDuelLog,
  hashText,
  importDuelLog,
  makeOrders,
  roundRobinLeaderboard,
  runDuel,
  serializeDuelLog,
  validateBid,
} from '../game/src/core.js';
import { BUILT_IN_BOTS, courier, marge, sprintV1, sprintV2, taktik, zufallFix } from '../game/src/bots.js';

function fixedBot(id, decideBid) {
  return { id, name: id, version: 'test', style: 'test', decideBid };
}

test('normal and boundary: every seed produces exactly 30 bounded orders', () => {
  for (const seed of ['0', '42', 'BOT-42', 'MAX', 'seed with spaces', '😀']) {
    const orders = makeOrders(seed);
    assert.equal(orders.length, ORDER_COUNT);
    for (const [index, order] of orders.entries()) {
      assert.equal(order.id, `O-${String(index + 1).padStart(2, '0')}`);
      assert.ok(Number.isInteger(order.size) && order.size >= 1 && order.size <= 5);
      assert.ok(Number.isInteger(order.ceiling) && order.ceiling >= 8 && order.ceiling <= 28);
    }
  }
});

test('normal and boundary: seed order generation is repeatable and seed-sensitive', () => {
  assert.deepEqual(makeOrders('same'), makeOrders('same'));
  assert.notDeepEqual(makeOrders('same'), makeOrders('different'));
});

test('normal and boundary: pass, integer, capacity, cost and ceiling bid rules', () => {
  const order = { size: 2, ceiling: 12 };
  assert.deepEqual(validateBid(null, order, 24), { bid: null, valid: false, reason: 'Passed' });
  assert.equal(validateBid(7.5, order, 24).reason, 'Bid must be a whole number');
  assert.equal(validateBid(6, order, 24).reason, 'Must bid above 6 cost');
  assert.equal(validateBid(13, order, 24).reason, 'Above 12 ceiling');
  assert.equal(validateBid(7, order, 1).reason, 'Need 2 capacity; 1 left');
  assert.deepEqual(validateBid(7, order, 2), { bid: 7, valid: true, reason: 'Valid' });
  assert.deepEqual(validateBid(12, order, 24), { bid: 12, valid: true, reason: 'Valid' });
  assert.equal(validateBid(Number.NaN, order, 24).valid, false);
});

test('normal and boundary: lowest valid bid wins and the winner earns bid minus unit cost', () => {
  const low = fixedBot('low', (state) => state.cost + 1);
  const high = fixedBot('high', (state) => state.cost + 3);
  const duel = runDuel('lowest-bid', low, high);
  const event = duel.events[0];
  assert.equal(event.winnerBotId, 'low');
  assert.equal(event.winningBid, event.seatA.bid);
  assert.equal(event.pointsEarned, event.winningBid - event.size * COST_PER_UNIT);
  assert.equal(event.seatA.capacityAfter, STARTING_CAPACITY - event.size);
  assert.equal(event.seatB.capacityAfter, STARTING_CAPACITY);
  assert.equal(event.scoreA, event.pointsEarned);
  assert.equal(event.scoreB, 0);
});

test('normal and boundary: equal valid bids always award the fixed Seat A tie priority', () => {
  const tieBid = (state) => state.priceCeiling > state.cost ? state.cost + 2 : null;
  const tieA = fixedBot('tie-a', tieBid);
  const tieB = fixedBot('tie-b', tieBid);
  const duel = runDuel('tie-seat', tieA, tieB);
  const tiedEvent = duel.events.find((event) => event.seatA.valid && event.seatB.valid && event.seatA.bid === event.seatB.bid);
  assert.ok(tiedEvent);
  assert.equal(tiedEvent.winnerSeat, 'A');
  assert.equal(tiedEvent.winnerBotId, tiedEvent.seatA.botId);
  assert.equal(duel.tiePriority, 'A');
});

test('normal and boundary: one valid bid wins; two passes leave the order unawarded', () => {
  const passing = fixedBot('pass', () => null);
  const bidding = fixedBot('bid', (state) => state.cost + 1);
  const single = runDuel('one-valid', passing, bidding).events[0];
  assert.equal(single.winnerBotId, 'bid');
  const empty = runDuel('none-valid', passing, fixedBot('pass-too', () => null)).events[0];
  assert.equal(empty.winnerSeat, null);
  assert.equal(empty.pointsEarned, 0);
  assert.equal(empty.seatA.capacityAfter, STARTING_CAPACITY);
  assert.equal(empty.seatB.capacityAfter, STARTING_CAPACITY);
});

test('normal and boundary: invalid bids and exhausted capacity do not spend units', () => {
  const invalid = fixedBot('invalid', (state) => state.priceCeiling + 1);
  const valid = fixedBot('valid', (state) => state.cost + 1);
  const duel = runDuel('capacity-edge', invalid, valid);
  assert.ok(duel.events.some((event) => event.seatA.capacityBefore < event.size || event.seatB.capacityBefore < event.size));
  for (const event of duel.events) {
    assert.ok(event.seatA.capacityAfter >= 0 && event.seatA.capacityAfter <= STARTING_CAPACITY);
    assert.ok(event.seatB.capacityAfter >= 0 && event.seatB.capacityAfter <= STARTING_CAPACITY);
    if (event.seatA.capacityBefore < event.size) {
      assert.equal(event.seatA.valid, false);
      assert.equal(event.seatA.capacityAfter, event.seatA.capacityBefore);
    }
    if (event.seatB.capacityBefore < event.size) {
      assert.equal(event.seatB.valid, false);
      assert.equal(event.seatB.capacityAfter, event.seatB.capacityBefore);
    }
  }
});

test('normal and boundary: each leg restarts capacity and reverses the seats on the same orders', () => {
  const duel = runDuel('seat-swap', sprintV1, taktik);
  assert.equal(duel.orders.length, 30);
  assert.equal(duel.events.length, 60);
  assert.deepEqual(duel.legs.map((leg) => [leg.seatA, leg.seatB]), [['sprint-v1', 'taktik'], ['taktik', 'sprint-v1']]);
  assert.equal(duel.events[0].seatA.capacityBefore, 24);
  assert.equal(duel.events[30].seatA.capacityBefore, 24);
  for (let index = 0; index < 30; index++) {
    assert.equal(duel.events[index].orderId, duel.events[index + 30].orderId);
    assert.equal(duel.events[index].size, duel.events[index + 30].size);
    assert.equal(duel.events[index].ceiling, duel.events[index + 30].ceiling);
  }
});

test('normal and boundary: higher total wins and equal totals draw', () => {
  const allPass = fixedBot('all-pass', () => null);
  const duelDraw = runDuel('draw', allPass, fixedBot('also-pass', () => null));
  assert.equal(duelDraw.result.draw, true);
  assert.equal(duelDraw.result.winnerId, null);
  assert.equal(duelDraw.result.botAScore, duelDraw.result.botBScore);
  const alwaysBid = fixedBot('always-bid', (state) => state.cost + 1);
  const duelWin = runDuel('win', alwaysBid, allPass);
  assert.equal(duelWin.result.winnerId, 'always-bid');
  assert.ok(duelWin.result.botAScore > duelWin.result.botBScore);
});

test('normal and boundary: every built-in strategy is deterministic over the same visible state', () => {
  const order = makeOrders('policy-check')[0];
  const states = [
    { seed: 'policy-check', leg: 1, orderIndex: 1, orderId: order.id, size: order.size, priceCeiling: order.ceiling, cost: order.size * 3, capacityLeft: 24, remainingOrders: 30, seat: 'A' },
    { seed: 'policy-check', leg: 2, orderIndex: 29, orderId: 'O-29', size: 5, priceCeiling: 8, cost: 15, capacityLeft: 3, remainingOrders: 2, seat: 'B' },
  ];
  for (const bot of [...BUILT_IN_BOTS, sprintV2]) {
    for (const state of states) assert.equal(bot.decideBid({ ...state, botId: bot.id }), bot.decideBid({ ...state, botId: bot.id }));
  }
  assert.ok(BUILT_IN_BOTS.length >= 4);
  assert.equal(zufallFix.decideBid({ ...states[0], botId: zufallFix.id }), zufallFix.decideBid({ ...states[0], botId: zufallFix.id }));
});

test('normal and boundary: same seed and bots serialize byte-for-byte; changed seed changes fingerprint', () => {
  const first = runDuel('stable-byte-log', sprintV1, taktik);
  const second = runDuel('stable-byte-log', sprintV1, taktik);
  assert.equal(serializeDuelLog(first), serializeDuelLog(second));
  assert.equal(first.hash, second.hash);
  assert.equal(hashText('stable-byte-log'), hashText('stable-byte-log'));
  assert.notEqual(runDuel('another-seed', sprintV1, taktik).hash, first.hash);
});

test('normal and boundary: full JSON export imports and verifies the fingerprint', () => {
  const duel = runDuel('round-trip', sprintV1, marge);
  const imported = importDuelLog(exportDuelLog(duel));
  assert.deepEqual(imported, duel);
  assert.throws(() => importDuelLog('{'), /valid JSON/);
  assert.throws(() => importDuelLog(JSON.stringify({ schema: 'wrong' })), /Expected botarena/);
  const altered = { ...duel, seed: 'changed' };
  assert.throws(() => importDuelLog(JSON.stringify(altered)), /hash mismatch/);
  const truncated = { ...duel, events: duel.events.slice(1) };
  assert.throws(() => importDuelLog(JSON.stringify(truncated)), /both 30-order legs/);
});

test('normal and boundary: leaderboard covers every pair and seat order, with 3/1/0 scoring', () => {
  const board = roundRobinLeaderboard(BUILT_IN_BOTS, ['L-1', 'L-2']);
  const pairs = (BUILT_IN_BOTS.length * (BUILT_IN_BOTS.length - 1)) / 2;
  const expectedDuels = pairs * 2 * 2;
  assert.equal(board.length, BUILT_IN_BOTS.length);
  for (const row of board) {
    assert.equal(row.games, (BUILT_IN_BOTS.length - 1) * 4);
    assert.equal(row.leaguePoints, row.wins * 3 + row.draws);
    assert.ok(Math.abs(row.averageScore - row.scoreTotal / row.games) < 1e-9);
  }
  assert.equal(board.reduce((sum, row) => sum + row.games, 0) / 2, expectedDuels);
  assert.throws(() => roundRobinLeaderboard([sprintV1], ['one']), /at least two/);
});

test('normal and boundary: version lab uses three opponents and identical seeds', () => {
  const comparison = compareVersions(sprintV1, sprintV2, [marge, taktik, courier], ['V-1', 'V-2']);
  assert.equal(comparison.rows.length, 6);
  assert.deepEqual(comparison.seeds, ['V-1', 'V-2']);
  assert.ok(comparison.rows.every((row) => ['marge', 'taktik', 'courier'].includes(row.opponentId)));
  assert.equal(comparison.totalChanged, comparison.changedOrders.length);
  assert.throws(() => compareVersions(sprintV1, sprintV2, [marge, taktik], ['one']), /at least three/);
  assert.throws(() => compareVersions(sprintV1, sprintV1, [marge, taktik, courier], ['one']), /distinct/);
});
