# BotArena — Replayable Duel Lab

[![make.fun bounty](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![make.fun rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/ero-z-kai/makefun-botarena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![make.fun reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/ero-z-kai/makefun-botarena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

An offline browser arena for deterministic sealed-bid delivery duels. The static app lives in `game/` and has no external dependencies, fonts, images, or network requests.

## Open the app

From the repository root, start the small Node standard-library file server:

```powershell
node serve.mjs
```

Then open `http://127.0.0.1:8765` in desktop Chrome. The server only serves files on your own computer. ES modules need a local HTTP origin in Chrome; the app itself stays offline.

## Duel rules

- A seeded route creates exactly 30 orders. Each order needs 1–5 capacity units and has an 8–28 point price ceiling.
- Each bot starts each leg with 24 capacity. Both bots see the current order, its ceiling, their own remaining capacity, and the public seed/turn context.
- A valid bid is a whole number above `size × 3`, at or below the ceiling, with enough capacity remaining. A bot may pass. An invalid bid cannot win.
- The lowest valid bid wins. A tie goes to the fixed Seat A priority. The winner spends the order's units and earns `bid − size × 3` points. An order with no valid bid is unawarded.
- The same 30 orders play again with the seats swapped and capacity reset. The higher combined score wins; equal scores draw.

## Built-in bots

| Bot | Policy |
| --- | --- |
| Sprint 1.0 | Minimum valid bid, focused on volume |
| Marge 1.0 | Bids at the ceiling for margin |
| Taktik 2.2 | Adjusts bid pressure to capacity and orders remaining |
| Zufall-fix 1.4 | Seeded pseudo-random bids, reproducible per turn |
| Courier 1.3 | Prices into the middle of the available spread |

The leaderboard runs every bot pair on three fixed seeds and reverses the initial seats. It awards 3 league points for a win and 1 for a draw. The version lab compares Sprint 1.0 and 1.1 against the same three opponents and seeds, then lists orders where the winner changed.

## Bot interface

Strategies are functions named `decideBid(state)` in `game/src/bots.js`. They return an integer bid or `null` to pass. `state` contains the seed, leg, order index and ID, order size, price ceiling, unit cost, the bot's remaining capacity, and remaining order count. The opponent's sealed bid is never passed to a strategy. The engine validates every response before it can win.

To add a policy, define a function that reads only the provided state, wrap it with the `buildBot(id, name, version, style, decideBid)` helper, and add the bot to `BUILT_IN_BOTS` in `game/src/bots.js`. Give it a distinct ID and keep it deterministic: derive any pseudo-random choice from `seed`, `botId`, `leg`, and `orderIndex`, not from wall-clock time or unseeded randomness.

## Replay and JSON logs

The replay view can rebuild a duel from its seed and bot versions. `exportDuelLog(log)` writes the full 60-event log as JSON; `importDuelLog(text)` checks the schema, event count, and FNV-1a 64-bit fingerprint before it opens the replay. The same seed and bot versions produce byte-identical compact JSON and the same displayed short hash.

## Dossier builder

`main.ts` targets Node 22 and uses only the Node standard library plus the official `vendor/makefun-game.ts` file. It copies `game/` and `screenshots/` to `MAKEFUN_OUTPUT_DIR` (or `/output`) and writes `dossier.json` with the official `buildDossier` function.

```powershell
$env:MAKEFUN_OUTPUT_DIR = 'work-output'
node main.ts
```

The screenshot files are the four real app renders in `screenshots/`: Arena, Replay, Leaderboard, and Version Lab. Each stays below the kit's 256 KiB image cap.

## Tests

Run the rule, determinism, replay, leaderboard, comparison, and dossier boundary checks with Node 22:

```powershell
node --test
```

## make.fun entry metadata

The public repository is `ero-z-kai/makefun-botarena`. `.makefun/owner.json` names the owner public key for make.fun attribution. The entry signature and make.fun submission are intentionally left for the owner to complete.
