import { BUILT_IN_BOTS, BOT_BY_ID, courier, marge, sprintV1, sprintV2, taktik } from './bots.js';
import { COST_PER_UNIT, ORDER_COUNT, compareVersions, exportDuelLog, importDuelLog, runDuel, roundRobinLeaderboard } from './core.js';

const screenRoot = document.querySelector('#screen-root');
const navRoot = document.querySelector('#primary-nav');
const screens = [
  { id: 'arena', number: '01', icon: '◈', label: 'Arena', hint: 'Live duel' },
  { id: 'replay', number: '02', icon: '↶', label: 'Replay', hint: 'Order by order' },
  { id: 'leaderboard', number: '03', icon: '▤', label: 'Leaderboard', hint: 'Round robin' },
  { id: 'compare', number: '04', icon: '⇄', label: 'Version lab', hint: 'A / B diff' },
  { id: 'developer', number: '05', icon: '</>', label: 'Developer', hint: 'Bot interface' },
];
const url = new URL(location.href);
const params = url.searchParams;
const validScreen = (id) => screens.some((screen) => screen.id === id);
const screenFromUrl = params.get('screen') || location.hash.slice(1) || 'arena';
const initialA = BOT_BY_ID.get(params.get('a')) || sprintV1;
let initialB = BOT_BY_ID.get(params.get('b')) || taktik;
if (initialA.id === initialB.id) initialB = courier;
const initialSeed = params.get('seed') || 'BOT-42';
const initialStep = Math.max(1, Math.min(ORDER_COUNT * 2, Number.parseInt(params.get('step') || '18', 10) || 18));

const state = {
  screen: validScreen(screenFromUrl) ? screenFromUrl : 'arena',
  seed: initialSeed,
  botA: initialA,
  botB: initialB,
  duel: runDuel(initialSeed, initialA, initialB),
  step: initialStep,
  running: false,
  league: null,
  comparison: null,
  comparisonOpponents: [marge.id, taktik.id, courier.id],
  toastTimer: null,
};

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const shortHash = (hash) => hash.slice(0, 12);
const niceNumber = (number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 }).format(number);
const bidText = (seat) => seat.valid ? `${seat.bid} pts` : seat.bid === null ? 'PASS' : `INVALID ${seat.bid}`;

function showToast(message, isError = false) {
  document.querySelector('.screen-toast')?.remove();
  const toast = document.createElement('div');
  toast.className = `screen-toast${isError ? ' error' : ''}`;
  toast.textContent = message;
  document.body.append(toast);
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.remove(), 2300);
}

function navigate(screen) {
  if (!validScreen(screen)) return;
  state.running = false;
  state.screen = screen;
  const next = new URL(location.href);
  next.hash = screen;
  history.replaceState(null, '', next);
  render();
}

function botOptions(selectedId) {
  return BUILT_IN_BOTS.map((bot) => `<option value="${escapeHtml(bot.id)}"${bot.id === selectedId ? ' selected' : ''}>${escapeHtml(bot.name)} · ${escapeHtml(bot.version)}</option>`).join('');
}

function navMarkup() {
  return screens.map((screen) => `<button class="nav-item${state.screen === screen.id ? ' active' : ''}" data-screen="${screen.id}" aria-current="${state.screen === screen.id ? 'page' : 'false'}"><span class="nav-icon">${screen.icon}</span><span class="nav-copy">${screen.label}</span><span class="nav-index">${screen.number}</span></button>`).join('');
}

function currentEvent() {
  return state.duel.events[Math.max(0, Math.min(state.duel.events.length - 1, state.step - 1))];
}

function matchScoresThrough(step) {
  const scores = { [state.botA.id]: 0, [state.botB.id]: 0 };
  for (const event of state.duel.events.slice(0, step)) {
    if (event.winnerBotId) scores[event.winnerBotId] += event.pointsEarned;
  }
  return scores;
}

function seatCard(seat, title, event, score, isB) {
  const fill = Math.max(0, Math.min(100, (seat.capacityAfter / 24) * 100));
  const bidClass = seat.valid ? 'valid' : seat.bid === null ? '' : 'invalid';
  const gain = event.winnerBotId === seat.botId ? `+${event.pointsEarned} earned` : seat.valid ? 'valid · no win' : 'no valid bid';
  return `<article class="seat-card card${isB ? ' seat-b' : ''}">
    <header class="seat-header"><div class="seat-name"><span class="seat-letter">${title}</span><div><h2>${escapeHtml(seat.name)}</h2><span class="bot-version">BUILD ${escapeHtml(seat.version)} · ${escapeHtml(seat.botId)}</span></div></div><span class="seat-position">SEAT ${title}</span></header>
    <div class="seat-score"><div class="score-block"><label>MATCH SCORE</label><div class="score-number">${niceNumber(score)}<small>PTS</small></div></div><div class="capacity-block"><label>CAPACITY LEFT</label><div class="capacity-number">${seat.capacityAfter}<small class="muted"> / 24</small></div><div class="capacity-track"><span style="width:${fill}%"></span></div></div></div>
    <div class="last-bid" title="${escapeHtml(seat.reason)}"><span>CLOSED BID</span><strong class="${bidClass}">${bidText(seat)}</strong><span class="bid-state">${escapeHtml(gain)}</span></div>
    <footer class="seat-footer"><span>${seat.capacityBefore - seat.capacityAfter > 0 ? `−${seat.capacityBefore - seat.capacityAfter} units spent` : 'No capacity spent this order'}</span><span>ORDER ${String(event.orderIndex).padStart(2, '0')}</span></footer>
  </article>`;
}

function progressMarkup() {
  return state.duel.events.map((event, index) => `<button class="${index + 1 < state.step ? 'done' : ''}${index + 1 === state.step ? ' current' : ''}" data-step="${index + 1}" title="Leg ${event.leg}, order ${event.orderIndex}"></button>`).join('');
}

function explainEvent(event) {
  const a = event.seatA;
  const b = event.seatB;
  if (event.winnerSeat === null) {
    const causes = [a.valid ? '' : `${a.name}: ${a.reason.toLowerCase()}`, b.valid ? '' : `${b.name}: ${b.reason.toLowerCase()}`].filter(Boolean).join(' · ');
    return { title: 'No valid bid · order stays open', text: causes || 'Both bots passed on this order; no score or capacity changes.' };
  }
  const winner = event.winnerSeat === 'A' ? a : b;
  const loser = event.winnerSeat === 'A' ? b : a;
  const tie = a.valid && b.valid && a.bid === b.bid;
  const comparison = loser.valid ? (tie ? 'Both valid bids matched; fixed Seat A priority breaks the tie.' : `The other valid bid was ${loser.bid} points.`) : `${loser.name} had no valid bid: ${loser.reason.toLowerCase()}.`;
  return { title: `${winner.name} wins at ${winner.bid} points`, text: `${comparison} ${winner.name} spends ${event.size} capacity and earns ${event.pointsEarned} points (${winner.bid} bid − ${event.size} × ${COST_PER_UNIT} cost).` };
}

function renderArena() {
  const event = currentEvent();
  const totals = matchScoresThrough(state.step);
  const explanation = explainEvent(event);
  const leg = state.duel.legs[event.leg - 1];
  const orderNumber = event.orderIndex;
  const matchSummary = state.step === state.duel.events.length ? `${state.duel.result.botAScore} — ${state.duel.result.botBScore}` : `${totals[state.botA.id]} — ${totals[state.botB.id]}`;
  return `<section class="page-heading"><div><div class="eyebrow">SEALED-BID DELIVERY · MATCH CONTROL</div><h1>Live duel <span class="soft">/ ${escapeHtml(state.botA.name)} vs ${escapeHtml(state.botB.name)}</span></h1><p class="subtitle">Two seats. Thirty orders. The same route played twice with seats swapped.</p></div><span class="live-pill"><i class="pulse-dot"></i> ${state.step >= 60 ? 'DUEL COMPLETE' : 'LIVE · PAUSED'}</span></section>
    <form class="setting-row" id="arena-form">
      <label class="field seed-field">SEED <input name="seed" value="${escapeHtml(state.seed)}" maxlength="40" aria-label="Duel seed"></label><span class="setting-divider"></span>
      <label class="field bot-field">SEAT A <select name="botA" aria-label="Seat A bot">${botOptions(state.botA.id)}</select></label>
      <label class="field bot-field">SEAT B <select name="botB" aria-label="Seat B bot">${botOptions(state.botB.id)}</select></label>
      <button class="button primary" type="submit">↻ New duel</button><span class="setting-note">${escapeHtml(state.botA.style)} vs ${escapeHtml(state.botB.style)}</span>
    </form>
    <div class="meta-strip"><div class="meta-cell"><span class="meta-label">SEED</span><strong class="meta-value seed">${escapeHtml(state.duel.seed)}</strong></div><div class="meta-cell"><span class="meta-label">DUEL LOG HASH</span><strong class="meta-value hash" title="${state.duel.hash}">${shortHash(state.duel.hash)}</strong></div><div class="meta-cell"><span class="meta-label">TOTAL SCORE</span><strong class="meta-value">${escapeHtml(matchSummary)}</strong></div></div>
    <div class="duel-board">
      ${seatCard(event.seatA, 'A', event, totals[event.seatA.botId], false)}
      <div class="mid-column"><span class="round-label">LEG ${event.leg} / 2</span><div class="vs-mark">VS</div><div class="order-core"><small>ORDER ${String(orderNumber).padStart(2, '0')} / 30</small><b>${event.size} units</b><span>Ceiling ${event.ceiling} pts</span></div><span class="winner-chip${event.winnerSeat === null ? ' none' : ''}">${event.winnerSeat === null ? 'NO WINNER' : `${escapeHtml(event.seatA.botId === event.winnerBotId ? event.seatA.name : event.seatB.name)} WINS`}</span></div>
      ${seatCard(event.seatB, 'B', event, totals[event.seatB.botId], true)}
    </div>
    <section class="track-card card"><div class="track-top"><span>DUEL TIMELINE · 2 × 30 ORDERS</span><strong>${String(state.step).padStart(2, '0')} / 60 · ${matchSummary} PTS</strong></div><div class="progress-track" role="group" aria-label="Duel order timeline">${progressMarkup()}</div><div class="track-foot"><span>LEG 1 · SEATS AS SELECTED</span><span class="priority">TIES → SEAT A</span><span>LEG 2 · SEATS SWAPPED</span></div></section>
    <div class="arena-bottom"><section class="control-card card"><button class="button ghost" data-action="previous" ${state.step <= 1 ? 'disabled' : ''}>← Back</button><button class="button primary" data-action="toggle-play">${state.running ? 'Ⅱ Pause' : state.step >= 60 ? '✓ Finished' : '▶ Play'}</button><button class="button" data-action="next" ${state.step >= 60 ? 'disabled' : ''}>Step forward →</button><button class="button ghost" data-action="restart">Reset</button><span class="step-counter">${state.running ? 'AUTO · 700 MS' : 'STEP CONTROLS'}</span></section><section class="decision-card card"><div class="decision-icon">↗</div><div><strong>${escapeHtml(explanation.title)}</strong><p>${escapeHtml(explanation.text)}</p></div></section></div>
    <div class="footer-note">${escapeHtml(leg.seatA)} (A) · ${escapeHtml(leg.seatB)} (B) · ${event.size} capacity required · cost ${event.size} × 3 pts · tie priority fixed at Seat A</div>`;
}

function replayRows(event) {
  const start = Math.max(0, state.step - 4);
  return state.duel.events.slice(start, state.step).map((row, index) => {
    const visibleIndex = start + index + 1;
    const winner = row.winnerSeat === 'A' ? row.seatA.name : row.winnerSeat === 'B' ? row.seatB.name : 'No winner';
    return `<div class="ledger-row${visibleIndex === state.step ? ' active' : ''}"><span class="order-id">${row.orderId}</span><span>Leg ${row.leg} · ${row.size} capacity · ceiling ${row.ceiling}</span><span class="score-chip">A ${row.seatA.bid ?? '—'} / B ${row.seatB.bid ?? '—'}</span><span class="score-chip">${row.seatA.capacityAfter} / ${row.seatB.capacityAfter} cap</span><span class="win">${escapeHtml(winner)}</span></div>`;
  }).join('');
}

function renderReplay() {
  const event = currentEvent();
  const explanation = explainEvent(event);
  const total = state.duel.events.length;
  return `<section class="page-heading"><div><div class="eyebrow">FORENSIC PLAYBACK · VERIFIED SEQUENCE</div><h1>Duel replay <span class="soft">/ step through the tape</span></h1><p class="subtitle">Regenerate a match from its seed, inspect every sealed bid and verify the exact log fingerprint.</p></div><span class="tag green">${escapeHtml(state.duel.bots.a.name)} ${escapeHtml(state.duel.bots.a.version)} × ${escapeHtml(state.duel.bots.b.name)} ${escapeHtml(state.duel.bots.b.version)}</span></section>
    <form class="setting-row" id="replay-form"><label class="field seed-field">SEED <input name="seed" value="${escapeHtml(state.duel.seed)}" maxlength="40" aria-label="Replay seed"></label><span class="setting-divider"></span><label class="field bot-field">BOT A <select name="botA">${botOptions(state.botA.id)}</select></label><label class="field bot-field">BOT B <select name="botB">${botOptions(state.botB.id)}</select></label><button class="button primary" type="submit">↻ Rebuild from seed</button></form>
    <div class="replay-head"><div class="replay-metric"><label>REPLAY SEED</label><strong title="${escapeHtml(state.duel.seed)}">${escapeHtml(state.duel.seed)}</strong><span class="metric-note">Same seed + same bot versions = byte-identical log</span></div><div class="replay-metric hash-metric"><label>DUEL LOG HASH · FNV-1A 64</label><strong title="${state.duel.hash}">${shortHash(state.duel.hash)}</strong><span class="metric-note">Fingerprint of the complete ${total}-event JSON log</span></div><div class="replay-metric"><label>DUEL SCORE</label><div class="metric-number"><strong>${state.duel.result.botAScore} : ${state.duel.result.botBScore}</strong></div><span class="metric-note">${state.duel.result.draw ? 'Draw' : `${escapeHtml(state.duel.result.winnerId === state.botA.id ? state.botA.name : state.botB.name)} wins by ${state.duel.result.margin}`}</span></div></div>
    <section class="track-card card"><div class="track-top"><span>ORDER PLAYBACK · LEG ${event.leg} · ORDER ${String(event.orderIndex).padStart(2, '0')}</span><strong>${String(state.step).padStart(2, '0')} / ${total}</strong></div><div class="progress-track">${progressMarkup()}</div><div class="track-foot"><span>${escapeHtml(event.orderId)} · ${event.size} UNITS</span><span>PRICE CEILING ${event.ceiling}</span><span>SEAT A TIE PRIORITY</span></div></section>
    <div class="replay-controls card"><button class="button ghost" data-action="previous" ${state.step <= 1 ? 'disabled' : ''}>← Previous</button><button class="button primary" data-action="next" ${state.step >= total ? 'disabled' : ''}>Next order →</button><button class="button" data-action="export-log">↓ Export log JSON</button><span class="field">EVENT ${String(state.step).padStart(2, '0')} / ${total}</span></div>
    <div class="replay-explain card"><h2>${escapeHtml(explanation.title)}</h2><p>${escapeHtml(explanation.text)} Capacity after this event: Seat A ${event.seatA.capacityAfter}, Seat B ${event.seatB.capacityAfter}. Running leg score: ${event.scoreA} : ${event.scoreB}.</p></div>
    <div class="section-title"><h2>Recent order tape</h2><span>SEALED BIDS · CAPACITY · WINNER</span></div><section class="replay-ledger card">${replayRows(event)}</section>`;
}

function renderLeaderboard() {
  if (!state.league) state.league = roundRobinLeaderboard(BUILT_IN_BOTS);
  const matches = state.league.reduce((sum, row) => sum + row.games, 0) / 2;
  const totalWins = state.league.reduce((sum, row) => sum + row.wins, 0);
  const botTone = (index) => index === 0 ? 'gold' : index === 1 ? 'blue' : '';
  const rows = state.league.map((row, index) => `<tr><td><span class="rank-number">${String(index + 1).padStart(2, '0')}</span></td><td><div class="bot-cell"><span class="bot-badge ${botTone(index)}">${escapeHtml(row.name.slice(0, 1))}</span><div><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(row.version)} · ${escapeHtml(row.style)}</small></div></div></td><td class="mono">${row.wins}–${row.draws}–${row.losses}</td><td><span class="point-pill">${row.leaguePoints}</span></td><td class="mono">${row.averageScore.toFixed(1)}</td><td class="mono muted">${row.games}</td></tr>`).join('');
  return `<section class="page-heading"><div><div class="eyebrow">LEAGUE TABLE · DETERMINISTIC FIXTURES</div><h1>Leaderboard <span class="soft">/ round robin</span></h1><p class="subtitle">Every built-in pair plays the same three seeds in both starting seat orders.</p></div><span class="tag green">${BUILT_IN_BOTS.length} BOTS · SEAT SWAPPED</span></section>
    <div class="stat-row"><article class="stat-card"><label>BUILT-IN BOTS</label><strong>${BUILT_IN_BOTS.length}</strong></article><article class="stat-card"><label>DUELS PLAYED</label><strong>${matches}</strong></article><article class="stat-card"><label>SEAT ORDERS</label><strong>2×</strong></article><article class="stat-card"><label>SEEDS</label><strong class="accent">11 · 42 · 2048</strong></article></div>
    <section class="table-card card"><table class="data-table"><thead><tr><th>RANK</th><th>BOT / POLICY</th><th>W–D–L</th><th>LEAGUE PTS</th><th>AVG SCORE</th><th>DUELS</th></tr></thead><tbody>${rows}</tbody></table></section>
    <div class="page-grid"><section><div class="section-title"><h2>Standings notes</h2><span>3 / 1 SCORING</span></div><div class="dev-note"><strong>Win = 3 points · Draw = 1 · Loss = 0.</strong> Every matchup is a complete 30-order duel, including its seat-swapped second leg. Starting seat order is also reversed across each fixture to make the league fair.</div></section><section><div class="section-title"><h2>Fixture coverage</h2><span>${totalWins} DECISIVE RESULTS</span></div><div class="log-keyline"><label>SEEDS</label><strong>11 · 42 · 2048</strong></div></section></div>`;
}

function compareData() {
  if (!state.comparison) state.comparison = null;
  const opponents = state.comparisonOpponents.map((id) => BOT_BY_ID.get(id)).filter(Boolean);
  if (!state.comparison || state.comparison.opponents.join('|') !== opponents.map((bot) => bot.id).join('|')) {
    const result = compareVersions(sprintV1, sprintV2, opponents, ['101', '202', '303']);
    state.comparison = { ...result, opponents: opponents.map((bot) => bot.id) };
  }
  return state.comparison;
}

function renderComparison() {
  const comparison = compareData();
  const rows = comparison.rows.map((row) => `<tr><td><strong>${escapeHtml(row.opponent)}</strong><small class="muted">Seed ${escapeHtml(row.seed)}</small></td><td class="mono">${row.scoreA}</td><td class="mono">${row.scoreB}</td><td>${row.scoreA > row.scoreB ? '<span class="tag gold">V1 higher</span>' : row.scoreB > row.scoreA ? '<span class="tag blue">V2 higher</span>' : '<span class="tag">EQUAL</span>'}</td><td class="mono">${row.changed}</td></tr>`).join('');
  const changed = comparison.changedOrders.slice(0, 24).map((item) => `<span class="change-chip">${escapeHtml(item.opponent)} · L${item.leg} ${item.orderId}: ${item.versionA} → ${item.versionB}</span>`).join('');
  const scoreA = comparison.rows.reduce((sum, row) => sum + row.scoreA, 0);
  const scoreB = comparison.rows.reduce((sum, row) => sum + row.scoreB, 0);
  return `<section class="page-heading"><div><div class="eyebrow">BOT REGRESSION LAB · MATCHED FIXTURES</div><h1>Version comparison <span class="soft">/ same route, same seed</span></h1><p class="subtitle">Sprint 1.0 and 1.1 face three opponents on identical order sequences.</p></div><span class="tag blue">9 MATCHED FIXTURES</span></section>
    <section class="version-hero card"><div class="version-pair"><div class="version-card"><small>BASELINE · X</small><strong>Sprint v1.0</strong><span>Cost + 1 · low-bid volume</span></div><span class="version-arrow">⇄</span><div class="version-card new"><small>CANDIDATE · Y</small><strong>Sprint v1.1</strong><span>Cost + 18% · spread-aware</span></div></div><div><label class="field">OPPONENT SET <select class="compare-select" id="compare-opponents"><option value="default">Marge · Taktik · Courier</option></select></label><p class="muted" style="margin:7px 0 0;font-size:8px">Three fixed seeds: 101 · 202 · 303</p></div></section>
    <section class="compare-scorebar card"><span class="tag gold">v1.0 aggregate</span><strong>${scoreA} pts</strong><span class="muted">→</span><span class="tag blue">v1.1 aggregate</span><strong>${scoreB} pts</strong><span class="delta">${comparison.totalChanged} ORDER WINNERS CHANGED</span></section>
    <section class="table-card card"><table class="data-table"><thead><tr><th>OPPONENT / SEED</th><th>V1.0 SCORE</th><th>V1.1 SCORE</th><th>SCORE EDGE</th><th>CHANGED ORDERS</th></tr></thead><tbody>${rows}</tbody></table></section>
    <div class="section-title"><h2>Orders where the result changed</h2><span>WINNER ROLE DIFF · FIRST 24 SHOWN</span></div><section class="change-list card">${changed || '<span class="muted">No winner changed in this fixture set.</span>'}</section><div class="footer-note">Each row replays the same 30 generated orders twice; only the candidate version changes.</div>`;
}

function renderDeveloper() {
  const sample = `export function bidForOrder(state) {\n  const cost = state.size * 3;\n  if (state.capacityLeft < state.size) return null;\n  if (state.priceCeiling <= cost) return null;\n  return Math.min(state.priceCeiling, cost + 2);\n}`;
  return `<section class="page-heading"><div><div class="eyebrow">DEVELOPER WORKBENCH · LOCAL API</div><h1>Build a bot <span class="soft">/ inspect the contract</span></h1><p class="subtitle">A strategy sees only the current public order and its own remaining capacity. Return a whole-number bid or pass.</p></div><span class="tag green">NO NETWORK · JSON LOGS</span></section>
    <div class="developer-grid"><section class="dev-card card"><h2>Bot interface · bidForOrder(state)</h2><p>The engine calls your deterministic policy once for each sealed order. The opponent's hidden bid is never part of the input.</p><div class="code-window"><div class="code-bar"><i class="code-dot"></i><i class="code-dot"></i><i class="code-dot"></i><span>strategy.js · ESM</span></div><pre><span class="code-key">export function</span> <span class="code-fn">bidForOrder</span>(state) {
  <span class="code-key">const</span> cost = state.size * 3;
  <span class="code-key">if</span> (state.capacityLeft &lt; state.size) <span class="code-key">return</span> <span class="code-fn">null</span>;
  <span class="code-key">if</span> (state.priceCeiling &lt;= cost) <span class="code-key">return</span> <span class="code-fn">null</span>;
  <span class="code-key">return</span> Math.min(state.priceCeiling, cost + 2);
}</pre></div>
      <div class="dev-list"><div><span class="check">✓</span><b>state.size</b><span>capacity units, 1–5</span></div><div><span class="check">✓</span><b>state.priceCeiling</b><span>whole points, 8–28</span></div><div><span class="check">✓</span><b>state.capacityLeft</b><span>your capacity, 0–24</span></div><div><span class="check">✓</span><b>state.seed / leg / orderIndex</b><span>stable context for seeded choices</span></div></div>
      <div class="dev-note"><strong>Engine validation:</strong> a bid is valid only when it is an integer, is above size × 3, does not exceed the ceiling, and fits your capacity. Lowest valid bid wins; exact ties go to Seat A.</div>
    </section><section class="dev-card card"><h2>Full duel log · JSON</h2><p>Export the complete 60-event duel or paste a BotArena log below to import and replay it. The hash is checked on import.</p><textarea class="json-area" id="log-json" spellcheck="false" aria-label="Duel log JSON">${escapeHtml(exportDuelLog(state.duel))}</textarea><div class="dev-actions"><button class="button primary" data-action="export-log">↓ Export JSON</button><button class="button" data-action="import-log">↳ Import & replay</button></div><div class="dev-status" id="dev-status">Schema ${escapeHtml(state.duel.schema)} · ${state.duel.events.length} events · hash ${shortHash(state.duel.hash)}</div><div class="dev-note"><strong>Byte-stable:</strong> exporting the same seed, bot pair, and versions produces the same compact log bytes and fingerprint.</div></section></div>
    <div class="footer-note">BOTARENA ENGINE · SEALED BIDS · 30 ORDERS × 2 LEGS · COST 3 PTS / UNIT</div>`;
}

function render() {
  navRoot.innerHTML = navMarkup();
  const names = { arena: 'ARENA', replay: 'REPLAY', leaderboard: 'LEADERBOARD', compare: 'VERSION LAB', developer: 'DEVELOPER' };
  document.querySelector('#crumb-current').textContent = names[state.screen];
  if (state.screen === 'arena') screenRoot.innerHTML = renderArena();
  else if (state.screen === 'replay') screenRoot.innerHTML = renderReplay();
  else if (state.screen === 'leaderboard') screenRoot.innerHTML = renderLeaderboard();
  else if (state.screen === 'compare') screenRoot.innerHTML = renderComparison();
  else screenRoot.innerHTML = renderDeveloper();
}

function makeNewDuel(form, defaultStep = 1) {
  const fields = new FormData(form);
  const seed = String(fields.get('seed') || '').trim() || 'BOT-42';
  const botA = BOT_BY_ID.get(String(fields.get('botA')));
  const botB = BOT_BY_ID.get(String(fields.get('botB')));
  if (!botA || !botB) return showToast('Choose two available bots.', true);
  if (botA.id === botB.id) return showToast('Choose different bot versions for a duel.', true);
  state.botA = botA;
  state.botB = botB;
  state.seed = seed;
  state.duel = runDuel(seed, botA, botB);
  state.step = defaultStep;
  state.running = false;
  render();
}

function moveStep(amount) {
  state.running = false;
  state.step = Math.max(1, Math.min(state.duel.events.length, state.step + amount));
  render();
}

function togglePlayback() {
  if (state.step >= state.duel.events.length) {
    state.step = 1;
    state.running = true;
  } else state.running = !state.running;
  render();
  clearInterval(window.botArenaTicker);
  if (state.running) {
    window.botArenaTicker = setInterval(() => {
      if (state.step >= state.duel.events.length) {
        state.running = false;
        clearInterval(window.botArenaTicker);
      } else state.step++;
      render();
    }, 700);
  }
}

function downloadLog() {
  const blob = new Blob([exportDuelLog(state.duel)], { type: 'application/json' });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = `botarena-${state.duel.seed}-${state.duel.hash.slice(0, 8).toLowerCase()}.json`;
  anchor.click();
  URL.revokeObjectURL(objectUrl);
  showToast('Full duel log exported as JSON.');
}

function importLog() {
  const textarea = document.querySelector('#log-json');
  const status = document.querySelector('#dev-status');
  try {
    const duel = importDuelLog(textarea.value);
    state.duel = duel;
    state.seed = duel.seed;
    state.botA = BOT_BY_ID.get(duel.bots.a.id) || { ...duel.bots.a, style: 'Imported log', decideBid: () => null };
    state.botB = BOT_BY_ID.get(duel.bots.b.id) || { ...duel.bots.b, style: 'Imported log', decideBid: () => null };
    state.step = 1;
    state.running = false;
    state.screen = 'replay';
    render();
    showToast(`Imported ${duel.events.length} verified events.`);
  } catch (error) {
    if (status) {
      status.textContent = error.message;
      status.classList.add('error');
    }
    showToast(error.message, true);
  }
}

navRoot.addEventListener('click', (event) => {
  const button = event.target.closest('[data-screen]');
  if (button) navigate(button.dataset.screen);
});

screenRoot.addEventListener('submit', (event) => {
  if (event.target.id !== 'arena-form' && event.target.id !== 'replay-form') return;
  event.preventDefault();
  makeNewDuel(event.target, 1);
});

screenRoot.addEventListener('click', (event) => {
  const stepButton = event.target.closest('[data-step]');
  if (stepButton) {
    state.step = Number(stepButton.dataset.step);
    state.running = false;
    render();
    return;
  }
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (!action) return;
  if (action === 'previous') moveStep(-1);
  else if (action === 'next') moveStep(1);
  else if (action === 'restart') { state.step = 1; state.running = false; render(); }
  else if (action === 'toggle-play') togglePlayback();
  else if (action === 'export-log') downloadLog();
  else if (action === 'import-log') importLog();
});

render();
