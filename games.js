'use strict';
const { randomInt } = require('node:crypto');

// ---------- Slots ----------
const SYMBOLS = [
  { s: '🍒', w: 7, three: 8 },
  { s: '🍋', w: 6, three: 12 },
  { s: '🔔', w: 4, three: 25 },
  { s: '⭐', w: 3, three: 50 },
  { s: '💎', w: 2, three: 100 },
  { s: '7️⃣', w: 1, three: 250 },
];
const TWO_CHERRY = 1; // exactly two cherries anywhere
const TOTAL_W = SYMBOLS.reduce((a, x) => a + x.w, 0);
function pickSymbol(rng) {
  let n = rng(TOTAL_W);
  for (const x of SYMBOLS) { if (n < x.w) return x; n -= x.w; }
}
function slotsMultiplier(reels) {
  if (reels[0] === reels[1] && reels[1] === reels[2]) return SYMBOLS.find(x => x.s === reels[0]).three;
  return reels.filter(r => r === '🍒').length === 2 ? TWO_CHERRY : 0;
}

// ---------- Roulette (European, single zero) ----------
const RED = new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
const ROULETTE_BETS = {
  red: [2, n => RED.has(n)], black: [2, n => n > 0 && !RED.has(n)],
  odd: [2, n => n % 2 === 1], even: [2, n => n > 0 && n % 2 === 0],
  low: [2, n => n >= 1 && n <= 18], high: [2, n => n >= 19],
  dozen1: [3, n => n >= 1 && n <= 12], dozen2: [3, n => n >= 13 && n <= 24], dozen3: [3, n => n >= 25],
};

// ---------- Wheel ----------
const WHEEL = [0,1.5,0,.5,2,0,1.5,.5,0,3,0,1.5,.5,0,2,0,1.5,.5,0,4];

// Each luck game: play(choice, rng) -> { multiplier, outcome }
const invalid = m => Object.assign(new Error(m), { status: 400 });
const LUCK = {
  slots: {
    name: 'Lucky Reels',
    play(_c, rng = randomInt) {
      const reels = [0, 1, 2].map(() => pickSymbol(rng).s);
      return { multiplier: slotsMultiplier(reels), outcome: { reels } };
    },
  },
  roulette: {
    name: 'Roulette',
    play(c, rng = randomInt) {
      const type = String(c.type);
      let mult, wins;
      if (type === 'number') {
        const pick = c.number;
        if (!Number.isInteger(pick) || pick < 0 || pick > 36) throw invalid('Pick a number from 0 to 36.');
        mult = 36; wins = n => n === pick;
      } else if (Object.hasOwn(ROULETTE_BETS, type)) {
        [mult, wins] = ROULETTE_BETS[type];
      } else throw invalid('Choose a roulette bet.');
      const number = rng(37);
      const color = number === 0 ? 'green' : RED.has(number) ? 'red' : 'black';
      return { multiplier: wins(number) ? mult : 0, outcome: { number, color, type } };
    },
  },
  dice: {
    name: 'Roll Under',
    play(c, rng = randomInt) {
      const target = c.target;
      if (!Number.isInteger(target) || target < 5 || target > 90) throw invalid('Target must be from 5 to 90.');
      const roll = rng(100) + 1;
      return { multiplier: roll <= target ? 97 / target : 0, outcome: { roll, target } };
    },
  },
  coin: {
    name: 'Coin Flip',
    play(c, rng = randomInt) {
      if (c.side !== 'heads' && c.side !== 'tails') throw invalid('Choose heads or tails.');
      const result = rng(2) ? 'tails' : 'heads';
      return { multiplier: result === c.side ? 1.95 : 0, outcome: { result, side: c.side } };
    },
  },
  wheel: {
    name: 'Fortune Wheel',
    play(_c, rng = randomInt) {
      const index = rng(WHEEL.length);
      return { multiplier: WHEEL[index], outcome: { index } };
    },
  },
};

// ---------- Memory Match (skill) ----------
const MEMORY = {
  name: 'Memory Match',
  faces: ['🦊','🐙','🦉','🐳','🦋','🐝','🦜','🐢'],
  maxMoves: 18,
  seconds: 180,
  // [highest move count, multiplier]
  table: [[9, 3], [11, 1.6], [13, 0.9], [15, 0.5], [18, 0.2]],
  deal(rng = randomInt) {
    const d = [...this.faces, ...this.faces];
    for (let i = d.length - 1; i > 0; i--) { const j = rng(i + 1); [d[i], d[j]] = [d[j], d[i]]; }
    return d;
  },
  multiplier(moves) { return (this.table.find(([m]) => moves <= m) || [0, 0])[1]; },
};

/** Credits returned to the player (stake included). `pct` is the admin payout setting. */
function payoutFor(bet, multiplier, pct) {
  return Math.floor((bet * multiplier * pct) / 100 + 1e-9);
}

/** Theoretical return-to-player at 100% payout, for the admin screen. */
function baseRtp() {
  let slots = 0;
  for (const a of SYMBOLS) for (const b of SYMBOLS) for (const c of SYMBOLS)
    slots += (a.w * b.w * c.w) / TOTAL_W ** 3 * slotsMultiplier([a.s, b.s, c.s]);
  return {
    slots, roulette: 36 / 37, dice: 0.97, coin: 0.975,
    wheel: WHEEL.reduce((a, b) => a + b, 0) / WHEEL.length,
    memory: null, // depends on the player
  };
}

module.exports = { LUCK, MEMORY, SYMBOLS, TWO_CHERRY, WHEEL, RED, payoutFor, baseRtp };
