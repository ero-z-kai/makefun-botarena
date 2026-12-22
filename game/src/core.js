export const ORDER_COUNT = 30;
export const STARTING_CAPACITY = 24;
export const COST_PER_UNIT = 3;
export const LOG_SCHEMA = 'botarena/duel-log/v1';

/** FNV-1a over UTF-8, used for stable seeds and compact, reproducible log fingerprints. */
export function hashText(text) {
  let hash = 0xcbf29ce484222325n;
  const mask = 0xffffffffffffffffn;
  for (const byte of new TextEncoder().encode(String(text))) {
    hash ^= BigInt(byte);
    hash = (hash * 0x100000001b3n) & mask;
  }
  return hash.toString(16).padStart(16, '0').toUpperCase();
}

export function makeRandom(seed) {
  let state = Number(BigInt(`0x${hashText(seed)}`) & 0xffffffffn) >>> 0;
  if (state === 0) state = 0x6d2b79f5;
  return function nextRandom() {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 4294967296;
  };
}

/** A seed creates one immutable sequence of thirty 1–5 unit orders with 8–28 point ceilings. */
export function makeOrders(seed) {
  const random = makeRandom(`${seed}|orders`);
  return Array.from({ length: ORDER_COUNT }, (_, index) => ({
    id: `O-${String(index + 1).padStart(2, '0')}`,
    size: 1 + Math.floor(random() * 5),
    ceiling: 8 + Math.floor(random() * 21),
  }));
}

function submittedBid(value) {
  if (value === null || value === undefined) return { bid: null, valid: false, reason: 'Passed' };
  if (!Number.isInteger(value)) return { bid: null, valid: false, reason: 'Bid must be a whole number' };
  return { bid: value, valid: true, reason: 'Valid' };
}

/** Applies every sealed-bid rule and returns the effective bid plus a human-readable reason. */
export function validateBid(value, order, capacityLeft) {
  const bid = submittedBid(value);
  if (!bid.valid) return bid;
  const cost = order.size * COST_PER_UNIT;
  if (capacityLeft < order.size) return { ...bid, valid: false, reason: `Need ${order.size} capacity; ${capacityLeft} left` };
  if (bid.bid <= cost) return { ...bid, valid: false, reason: `Must bid above ${cost} cost` };
  if (bid.bid > order.ceiling) return { ...bid, valid: false, reason: `Above ${order.ceiling} ceiling` };
  return bid;
}

function botView(bot, opponent, order, leg, orderIndex, seat, capacityLeft, seed) {
  return {
    seed: String(seed),
    leg,
    seat,
    botId: bot.id,
    botVersion: bot.version,
    opponentId: opponent.id,
    orderIndex,
    orderId: order.id,
    size: order.size,
    priceCeiling: order.ceiling,
    cost: order.size * COST_PER_UNIT,
    capacityLeft,
    remainingOrders: ORDER_COUNT - orderIndex,
  };
}

function resolveOrder(order, seatA, seatB, capacity, legScores, leg, orderIndex) {
  const a = validateBid(seatA.rawBid, order, capacity.A);
  const b = validateBid(seatB.rawBid, order, capacity.B);
  let winnerSeat = null;
  if (a.valid && b.valid) winnerSeat = a.bid <= b.bid ? 'A' : 'B'; // Seat A has fixed tie priority.
  else if (a.valid) winnerSeat = 'A';
  else if (b.valid) winnerSeat = 'B';

  const winningBid = winnerSeat === 'A' ? a.bid : winnerSeat === 'B' ? b.bid : null;
  const pointsEarned = winningBid === null ? 0 : winningBid - order.size * COST_PER_UNIT;
  if (winnerSeat) {
    capacity[winnerSeat] -= order.size;
    legScores[winnerSeat] += pointsEarned;
  }
  return {
    leg,
    orderIndex,
    orderId: order.id,
    size: order.size,
    ceiling: order.ceiling,
    unitCost: COST_PER_UNIT,
    seatA: {
      botId: seatA.bot.id,
      name: seatA.bot.name,
      version: seatA.bot.version,
      bid: a.bid,
      valid: a.valid,
      reason: a.reason,
      capacityBefore: seatA.capacityBefore,
      capacityAfter: capacity.A,
      scoreAfter: legScores.A,
    },
    seatB: {
      botId: seatB.bot.id,
      name: seatB.bot.name,
      version: seatB.bot.version,
      bid: b.bid,
      valid: b.valid,
      reason: b.reason,
      capacityBefore: seatB.capacityBefore,
      capacityAfter: capacity.B,
      scoreAfter: legScores.B,
    },
    winnerSeat,
    winnerBotId: winnerSeat === 'A' ? seatA.bot.id : winnerSeat === 'B' ? seatB.bot.id : null,
    winningBid,
    pointsEarned,
    scoreA: legScores.A,
    scoreB: legScores.B,
  };
}

/** Runs the same thirty orders twice, with the seat assignment reversed in the second leg. */
export function runDuel(seed, botA, botB) {
  if (!botA || typeof botA.decideBid !== 'function' || !botA.id) throw new TypeError('Bot A needs an id and decideBid(state) function');
  if (!botB || typeof botB.decideBid !== 'function' || !botB.id) throw new TypeError('Bot B needs an id and decideBid(state) function');
  if (botA.id === botB.id) throw new RangeError('Choose two distinct bot versions for a duel');

  const orders = makeOrders(seed);
  const events = [];
  const botScores = { [botA.id]: 0, [botB.id]: 0 };
  const legs = [];
  for (let leg = 1; leg <= 2; leg++) {
    const seatBots = leg === 1 ? { A: botA, B: botB } : { A: botB, B: botA };
    const capacity = { A: STARTING_CAPACITY, B: STARTING_CAPACITY };
    const legScores = { A: 0, B: 0 };
    const firstEvent = events.length;
    for (let orderIndex = 0; orderIndex < orders.length; orderIndex++) {
      const order = orders[orderIndex];
      const botASeat = seatBots.A;
      const botBSeat = seatBots.B;
      const stateA = botView(botASeat, botBSeat, order, leg, orderIndex + 1, 'A', capacity.A, seed);
      const stateB = botView(botBSeat, botASeat, order, leg, orderIndex + 1, 'B', capacity.B, seed);
      const beforeA = capacity.A;
      const beforeB = capacity.B;
      const event = resolveOrder(
        order,
        { bot: botASeat, rawBid: botASeat.decideBid(stateA), capacityBefore: beforeA },
        { bot: botBSeat, rawBid: botBSeat.decideBid(stateB), capacityBefore: beforeB },
        capacity,
        legScores,
        leg,
        orderIndex + 1,
      );
      events.push(event);
      if (event.winnerBotId) botScores[event.winnerBotId] += event.pointsEarned;
    }
    legs.push({
      number: leg,
      seatA: seatBots.A.id,
      seatB: seatBots.B.id,
      scoreA: legScores.A,
      scoreB: legScores.B,
      capacityA: capacity.A,
      capacityB: capacity.B,
      firstEvent,
      eventCount: orders.length,
    });
  }

  const scoreA = botScores[botA.id];
  const scoreB = botScores[botB.id];
  const winnerId = scoreA > scoreB ? botA.id : scoreB > scoreA ? botB.id : null;
  const payload = {
    schema: LOG_SCHEMA,
    seed: String(seed),
    tiePriority: 'A',
    orderCount: ORDER_COUNT,
    bots: {
      a: { id: botA.id, name: botA.name, version: botA.version },
      b: { id: botB.id, name: botB.name, version: botB.version },
    },
    orders,
    legs,
    events,
    result: {
      botAScore: scoreA,
      botBScore: scoreB,
      winnerId,
      draw: winnerId === null,
      margin: Math.abs(scoreA - scoreB),
    },
  };
  return { ...payload, hash: hashText(JSON.stringify(payload)) };
}

export function serializeDuelLog(log) {
  return JSON.stringify(log);
}

export function exportDuelLog(log) {
  return `${JSON.stringify(log, null, 2)}\n`;
}

/** Reads a full exported log and rejects wrong schemas, truncated matches, or altered bytes. */
export function importDuelLog(source) {
  let log;
  try {
    log = JSON.parse(String(source));
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!log || log.schema !== LOG_SCHEMA) throw new Error(`Expected ${LOG_SCHEMA}.`);
  if (!Array.isArray(log.orders) || log.orders.length !== ORDER_COUNT) throw new Error('A duel log must hold all 30 orders.');
  if (!Array.isArray(log.events) || log.events.length !== ORDER_COUNT * 2) throw new Error('A duel log must hold both 30-order legs.');
  if (!log.bots?.a?.id || !log.bots?.b?.id || !log.result) throw new Error('The duel log is missing bot or result data.');
  const { hash, ...payload } = log;
  const expected = hashText(JSON.stringify(payload));
  if (hash !== expected) throw new Error(`Log hash mismatch: expected ${expected}.`);
  return log;
}

function makeRoundRow(bot, seeds) {
  return { id: bot.id, name: bot.name, version: bot.version, style: bot.style, wins: 0, draws: 0, losses: 0, leaguePoints: 0, scoreTotal: 0, games: 0, seeds };
}

/** Complete round robin: each pair plays each seed in both initial seat orders. */
export function roundRobinLeaderboard(bots, seeds = ['11', '42', '2048']) {
  if (bots.length < 2) throw new RangeError('A round robin needs at least two bots.');
  const rows = new Map(bots.map((bot) => [bot.id, makeRoundRow(bot, seeds)]));
  for (let i = 0; i < bots.length; i++) {
    for (let j = i + 1; j < bots.length; j++) {
      for (const seed of seeds) {
        for (const [a, b] of [[bots[i], bots[j]], [bots[j], bots[i]]]) {
          const duel = runDuel(seed, a, b);
          const rowA = rows.get(a.id);
          const rowB = rows.get(b.id);
          rowA.games++;
          rowB.games++;
          rowA.scoreTotal += duel.result.botAScore;
          rowB.scoreTotal += duel.result.botBScore;
          if (duel.result.draw) {
            rowA.draws++;
            rowB.draws++;
            rowA.leaguePoints++;
            rowB.leaguePoints++;
          } else if (duel.result.winnerId === a.id) {
            rowA.wins++;
            rowB.losses++;
            rowA.leaguePoints += 3;
          } else {
            rowB.wins++;
            rowA.losses++;
            rowB.leaguePoints += 3;
          }
        }
      }
    }
  }
  return [...rows.values()]
    .map((row) => ({ ...row, averageScore: row.games ? row.scoreTotal / row.games : 0 }))
    .sort((a, b) => b.leaguePoints - a.leaguePoints || b.averageScore - a.averageScore || b.wins - a.wins || a.id.localeCompare(b.id));
}

function winnerRole(event, candidateId, opponentId) {
  if (event.winnerBotId === candidateId) return 'candidate';
  if (event.winnerBotId === opponentId) return 'opponent';
  return 'none';
}

/** Compares two candidate versions on identical seeds and the same three-or-more opponents. */
export function compareVersions(versionA, versionB, opponents, seeds = ['101', '202', '303']) {
  if (versionA.id === versionB.id) throw new RangeError('Version ids must be distinct.');
  if (opponents.length < 3) throw new RangeError('Version comparison needs at least three opponents.');
  const rows = [];
  const changedOrders = [];
  for (const opponent of opponents) {
    for (const seed of seeds) {
      const duelA = runDuel(seed, versionA, opponent);
      const duelB = runDuel(seed, versionB, opponent);
      let changed = 0;
      duelA.events.forEach((eventA, index) => {
        const eventB = duelB.events[index];
        const roleA = winnerRole(eventA, versionA.id, opponent.id);
        const roleB = winnerRole(eventB, versionB.id, opponent.id);
        if (roleA !== roleB) {
          changed++;
          changedOrders.push({ opponent: opponent.name, seed, leg: eventA.leg, orderId: eventA.orderId, versionA: roleA, versionB: roleB });
        }
      });
      rows.push({
        opponent: opponent.name,
        opponentId: opponent.id,
        seed,
        scoreA: duelA.result.botAScore,
        scoreB: duelB.result.botAScore,
        winsA: duelA.result.winnerId === versionA.id ? 1 : duelA.result.draw ? 0.5 : 0,
        winsB: duelB.result.winnerId === versionB.id ? 1 : duelB.result.draw ? 0.5 : 0,
        changed,
        hashA: duelA.hash,
        hashB: duelB.hash,
      });
    }
  }
  return {
    versionA: { id: versionA.id, name: versionA.name, version: versionA.version },
    versionB: { id: versionB.id, name: versionB.name, version: versionB.version },
    seeds: [...seeds],
    rows,
    changedOrders,
    totalChanged: changedOrders.length,
  };
}
