'use strict';
let cfg, me = null, viewId = 0;
const view = document.getElementById('view');
/** Add to the page, skipping the empty slots left by conditional content. */
const addToPage = (...nodes) => view.append(...nodes.filter(Boolean));
const RED = [1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmt = n => Number(n).toLocaleString('en-US');
const when = t => new Date(t).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });

/** Build DOM nodes. Text is always inserted as text, never as HTML. */
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat().filter(x => x !== null && x !== undefined && x !== false));
  return el;
}

function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove('show'), 3500);
}

async function api(url, body) {
  const res = await fetch('/api/' + url, body === undefined ? {} :
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) {
    if (res.status === 401 && me) { me = null; drawHeader(); location.hash = '#/login'; }
    throw new Error(data.error);
  }
  return data;
}
/** Run an action, showing any error to the user. */
const act = fn => async e => { e?.preventDefault(); try { await fn(e); } catch (err) { toast(err.message); } };

function setMe(user) { me = user; drawHeader(); }
function drawHeader() {
  const link = (hash, text) => h('a', { class: 'nav', href: hash }, text);
  document.getElementById('top').replaceChildren(
    h('a', { class: 'brand', href: '#/' }, '♠ Velvet Ace'),
    link('#/', 'Games'), link('#/leaders', 'Leaderboard'),
    ...(me ? [
      link('#/profile', `${me.avatar} ${me.displayName}`),
      me.role === 'admin' ? link('#/admin', 'Admin') : null,
      h('span', { class: 'chip', id: 'balance' }, `${fmt(me.balance)} cr`),
      h('button', { onclick: act(async () => { await api('logout', {}); setMe(null); location.hash = '#/'; route(); }) }, 'Sign out'),
    ] : [link('#/login', 'Sign in'), h('a', { class: 'btn primary', href: '#/register' }, 'Join')]).filter(Boolean));
}

const field = (label, props) => h('label', null, label, h(props.tag || 'input', props));
const table = (heads, rows) => h('div', { class: 'table' }, rows.length
  ? h('table', null, h('thead', null, h('tr', null, heads.map(x => h('th', null, x)))),
      h('tbody', null, rows.map(r => h('tr', null, r.map(c => c instanceof Node && c.tagName === 'TD' ? c : h('td', null, c))))))
  : h('p', { class: 'mute' }, 'Nothing here yet.'));
const signed = n => h('td', { class: n >= 0 ? 'win' : 'loss' }, (n > 0 ? '+' : '') + fmt(n));
const stat = (label, value) => h('div', { class: 'panel stat' }, h('b', null, value), label);
const gameName = id => cfg.games.find(g => g.id === id)?.name || id;

// ---------- Lobby ----------
const ART = { slots: ['🎰', 'Three reels, one payline. Top prize pays 250×.'], roulette: ['🎡', 'Single-zero table. Colours, dozens or one number.'],
  dice: ['🎲', 'Pick your own odds and roll under the target.'], coin: ['🪙', 'Heads or tails for 1.95×.'],
  wheel: ['🎯', 'One spin, up to 4× your stake.'], memory: ['🧠', 'Find all 8 pairs in as few moves as you can.'] };

function lobby() {
  addToPage(
    h('h1', null, me ? `Good to see you, ${me.displayName}` : 'Five games of chance. One of skill.'),
    h('p', { class: 'mute' }, `Play money only. New players start with ${fmt(cfg.startCredits)} credits.`),
    me && cfg.dailyBonus > 0 ? h('p', null, h('button', {
      class: 'primary', disabled: me.nextBonusAt > Date.now(),
      onclick: act(async () => { const r = await api('bonus', {}); setMe(r.user); toast(`+${r.amount} credits`); route(); }),
    }, me.nextBonusAt > Date.now() ? `Next bonus ${when(me.nextBonusAt)}` : `Claim ${fmt(cfg.dailyBonus)} daily credits`)) : null,
    h('div', { class: 'grid' }, cfg.games.map(g => h('a', { class: 'panel card', href: `#/play/${g.id}` },
      h('span', { class: 'art' }, ART[g.id][0]), h('h2', null, g.name), h('span', null, ART[g.id][1]),
      h('span', { class: 'tag' }, g.enabled ? (g.id === 'memory' ? 'Skill' : 'Luck') + ` · ${g.minBet}–${g.maxBet} cr` : 'Closed')))));
}

// ---------- Sign in / register ----------
function authPage(isRegister) {
  const user = field('Username', { name: 'username', autocomplete: 'username', required: true });
  const pass = field('Password', { name: 'password', type: 'password', autocomplete: isRegister ? 'new-password' : 'current-password', required: true });
  const adult = h('input', { type: 'checkbox' });
  if (isRegister && !cfg.registrationOpen) return addToPage(h('p', { class: 'center' }, 'Registration is closed right now.'));
  addToPage(h('form', { class: 'panel stack narrow', onsubmit: act(async () => {
    const body = { username: user.lastChild.value, password: pass.lastChild.value };
    if (isRegister) body.adult = adult.checked;
    const r = await api(isRegister ? 'register' : 'login', body);
    setMe(r.user); location.hash = r.user.mustChange ? '#/profile' : '#/';
  }) },
    h('h2', null, isRegister ? 'Create your account' : 'Sign in'), user, pass,
    isRegister ? h('label', { class: 'check' }, adult, 'I am 18 or older') : null,
    h('button', { class: 'primary' }, isRegister ? 'Join' : 'Sign in'),
    h('a', { href: isRegister ? '#/login' : '#/register' }, isRegister ? 'I already have an account' : 'Create an account')));
}

// ---------- Luck games ----------
function wheelSvg(values) {
  const NS = 'http://www.w3.org/2000/svg', step = 360 / values.length;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '-105 -105 210 210');
  const add = (tag, attrs, text) => {
    const e = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
    if (text) e.textContent = text;
    svg.append(e);
  };
  const pt = d => [100 * Math.sin(d * Math.PI / 180), -100 * Math.cos(d * Math.PI / 180)].join(' ');
  values.forEach((v, i) => {
    const fill = v === 0 ? (i % 4 ? '#3a1a2b' : '#24111c') : v >= 3 ? '#e8b65a' : v >= 1.5 ? '#c8324f' : '#2f9e6e';
    add('path', { d: `M0 0 L${pt(i * step - step / 2)} A100 100 0 0 1 ${pt(i * step + step / 2)} Z`, fill, stroke: '#f6ead9', 'stroke-width': .6 });
    add('text', { transform: `rotate(${i * step}) translate(0 -80)`, 'text-anchor': 'middle', 'font-size': 10, 'font-weight': 700, fill: v >= 3 ? '#2a1508' : '#fff' }, `${v}×`);
  });
  add('circle', { r: 14, fill: '#e8b65a' });
  return svg;
}

const LUCK_UI = {
  slots(stage, controls, g) {
    const reels = [0, 1, 2].map(() => h('div', { class: 'reel' }, '7️⃣'));
    stage.append(h('div', { class: 'reels' }, reels));
    controls.append(h('p', { class: 'mute' }, 'Three of a kind: ' + cfg.paytables.slots.map(([s, m]) => `${s} ${m}×`).join('  ') +
      `  ·  exactly two 🍒 ${cfg.paytables.twoCherry}×`));
    return { choice: () => ({}), async animate(o) {
      reels.forEach(r => r.classList.add('spin'));
      for (let i = 0; i < 3; i++) { await sleep(450); reels[i].classList.remove('spin'); reels[i].textContent = o.reels[i]; }
      return o.reels.join(' ');
    } };
  },
  roulette(stage, controls) {
    let pick = { type: 'red' };
    const ball = h('div', { class: 'ball', style: 'background:#24111c' }, '?');
    stage.append(ball);
    const buttons = [];
    const opt = (label, value, cls = '') => {
      const b = h('button', { type: 'button', class: cls, onclick: () => { pick = value; buttons.forEach(x => x.classList.remove('on')); b.classList.add('on'); } }, label);
      buttons.push(b); return b;
    };
    controls.append(
      h('div', { class: 'row' }, opt('Red 2×', { type: 'red' }, 'r on'), opt('Black 2×', { type: 'black' }, 'k'), opt('Odd 2×', { type: 'odd' }),
        opt('Even 2×', { type: 'even' }), opt('1–18 2×', { type: 'low' }), opt('19–36 2×', { type: 'high' }),
        opt('1–12 3×', { type: 'dozen1' }), opt('13–24 3×', { type: 'dozen2' }), opt('25–36 3×', { type: 'dozen3' })),
      h('p', { class: 'mute' }, 'Or one number, paying 36× including your stake:'),
      h('div', { class: 'nums' }, Array.from({ length: 37 }, (_, n) =>
        opt(String(n), { type: 'number', number: n }, n === 0 ? 'g' : RED.includes(n) ? 'r' : 'k'))));
    const paint = n => { ball.textContent = n; ball.style.background = n === 0 ? '#1f7a52' : RED.includes(n) ? '#a3243d' : '#0d0709'; };
    return { choice: () => pick, async animate(o) {
      for (let i = 0; i < 18; i++) { paint(Math.floor(Math.random() * 37)); await sleep(50 + i * 7); }
      paint(o.number); return `${o.number} ${o.color}`;
    } };
  },
  dice(stage, controls, g) {
    const target = h('input', { type: 'range', min: 5, max: 90, value: '50' });
    const num = h('div', { class: 'dice' }, '00'), fill = h('i'), info = h('p', { class: 'mute' });
    const update = () => {
      fill.style.width = target.value + '%';
      info.textContent = `Win if the roll (1–100) is ${target.value} or lower · ${target.value}% chance · pays ${(97 / target.value * g.payoutPct / 100).toFixed(2)}×`;
    };
    target.addEventListener('input', update); update();
    stage.append(num, h('div', { class: 'bar' }, fill));
    controls.append(h('label', null, 'Target', target), info);
    return { choice: () => ({ target: Number(target.value) }), async animate(o) {
      for (let i = 0; i < 14; i++) { num.textContent = 1 + Math.floor(Math.random() * 100); await sleep(60); }
      num.textContent = o.roll; return `Rolled ${o.roll}`;
    } };
  },
  coin(stage, controls) {
    let side = 'heads';
    const coin = h('div', { class: 'coin' }, 'HEADS');
    const buttons = ['heads', 'tails'].map(s => h('button', { type: 'button', class: s === side ? 'on' : '',
      onclick: () => { side = s; buttons.forEach(b => b.classList.toggle('on', b.textContent.toLowerCase() === s)); } }, s[0].toUpperCase() + s.slice(1)));
    stage.append(coin); controls.append(h('div', { class: 'row' }, buttons));
    return { choice: () => ({ side }), async animate(o) {
      coin.classList.add('spin'); await sleep(1100); coin.classList.remove('spin');
      coin.textContent = o.result.toUpperCase(); return `It's ${o.result}`;
    } };
  },
  wheel(stage) {
    const values = cfg.paytables.wheel, svg = wheelSvg(values);
    let angle = 0;
    stage.append(h('div', { class: 'wheelbox' }, h('span', { class: 'pointer' }, '▼'), svg));
    return { choice: () => ({}), async animate(o) {
      const step = 360 / values.length;
      angle += 1440 + ((360 - o.index * step - angle % 360) + 360) % 360;
      svg.style.transform = `rotate(${angle}deg)`;
      await sleep(matchMedia('(prefers-reduced-motion: reduce)').matches ? 100 : 3100);
      return `${values[o.index]}× segment`;
    } };
  },
};

function betInput(g) {
  return h('input', { type: 'number', min: g.minBet, max: g.maxBet, step: 1, value: String(g.minBet), required: true });
}

function luckGame(g) {
  const stage = h('div', { class: 'panel stage' }), controls = h('div', { class: 'stack' });
  const result = h('div', { class: 'result', 'aria-live': 'polite' });
  const ui = LUCK_UI[g.id](stage, controls, g);
  stage.append(result);
  const bet = betInput(g), button = h('button', { class: 'primary' }, 'Play');
  const form = h('form', { class: 'panel stack', onsubmit: act(async () => {
    button.disabled = true; result.textContent = ''; result.className = 'result';
    try {
      const r = await api('play', { game: g.id, bet: Number(bet.value), choice: ui.choice() });
      const text = await ui.animate(r.outcome);
      const net = r.payout - r.bet;
      result.textContent = `${text} — ` + (net > 0 ? `you win ${fmt(r.payout)}` : r.payout ? `${fmt(r.payout)} returned` : 'no win');
      if (net) result.classList.add(net > 0 ? 'win' : 'loss');
      setMe(r.user);
    } finally { button.disabled = false; }
  }) },
    controls, h('label', null, `Bet (${g.minBet}–${g.maxBet} credits)`, bet), button,
    g.payoutPct < 100 ? h('p', { class: 'mute' }, `All winnings are currently paid at ${g.payoutPct}% of the listed multipliers.`) : null);
  addToPage(h('h1', null, g.name), h('div', { class: 'grid' }, stage, form));
}

// ---------- Memory Match ----------
async function memoryGame(g) {
  const mine = viewId;
  const first = await api('memory');
  if (mine !== viewId) return;
  let round = first.round, busy = false;
  setMe(first.user);
  const board = h('div', { class: 'cards' }), status = h('div', { class: 'result', 'aria-live': 'polite' }), clock = h('div', { class: 'mute' });
  const controls = h('div', { class: 'panel stack' });
  const cards = Array.from({ length: 16 }, (_, i) => h('button', { type: 'button', 'aria-label': `Card ${i + 1}`, onclick: act(() => flip(i)) }));
  board.append(...cards);
  const show = (i, face) => { cards[i].textContent = face || ''; cards[i].classList.toggle('up', !!face); };
  const moves = n => { status.textContent = `Moves: ${n} of ${cfg.paytables.memoryMoves}`; };

  function drawControls() {
    const bet = betInput(g);
    controls.replaceChildren(
      h('h3', null, 'Fewer moves, bigger payout'),
      table(['Finish in', 'Pays'], cfg.paytables.memory.map(([m, x]) => [`${m} moves or fewer`, `${+(x * g.payoutPct / 100).toFixed(2)}×`])),
      h('p', { class: 'mute' }, `You have ${cfg.paytables.memorySeconds} seconds. Running out of time or moves loses the bet.`),
      round
        ? h('button', { class: 'danger', onclick: act(async () => {
            const r = await api('memory/forfeit', {}); setMe(r.user); round = null; status.textContent = 'Round forfeited.'; drawControls();
          }) }, 'Give up this round')
        : h('form', { class: 'stack', onsubmit: act(async () => {
            const r = await api('memory/start', { bet: Number(bet.value) });
            round = r.round; setMe(r.user); cards.forEach((_, i) => show(i, null)); moves(0); drawControls();
          }) }, h('label', null, `Bet (${g.minBet}–${g.maxBet} credits)`, bet), h('button', { class: 'primary' }, 'Deal cards')));
  }

  async function flip(i) {
    if (!round) return toast('Place a bet and deal the cards first.');
    if (busy || cards[i].classList.contains('up')) return;
    busy = true;
    try {
      const r = await api('memory/flip', { index: i });
      show(i, r.card.face);
      if (r.match === undefined) { round.first = i; return; }
      const other = round.first; round.first = null; moves(r.moves);
      if (!r.match) { await sleep(800); show(i, null); show(other, null); }
      if (r.result) {
        round = null; setMe(r.user);
        status.textContent = r.result.payout > 0
          ? `${r.result.won ? 'All pairs found' : 'Done'} in ${r.result.moves} moves — ${fmt(r.result.payout)} credits`
          : r.result.won ? `Solved in ${r.result.moves} moves — no payout this time` : 'Out of moves';
        drawControls();
      }
    } catch (e) {
      const r = await api('memory'); round = r.round; setMe(r.user); drawControls(); throw e;
    } finally { busy = false; }
  }

  if (round) { round.cards.forEach((f, i) => show(i, f)); moves(round.moves); }
  drawControls();
  addToPage(h('h1', null, g.name), h('div', { class: 'grid' }, h('div', { class: 'panel stage' }, clock, board, status), controls));
  const timer = setInterval(async () => {
    if (mine !== viewId) return clearInterval(timer);
    if (!round) { clock.textContent = ''; return; }
    const left = Math.ceil((round.expires - Date.now()) / 1000);
    clock.textContent = `Time left: ${Math.max(0, left)}s`;
    if (left <= 0) { round = null; status.textContent = 'Time is up.'; drawControls(); try { setMe((await api('memory')).user); } catch {} }
  }, 500);
}

function play(id) {
  const g = cfg.games.find(x => x.id === id);
  if (!g) return lobby();
  if (!me) return authPage(false);
  if (!g.enabled && id !== 'memory') return addToPage(h('h1', null, g.name), h('p', null, 'This game is closed right now.'));
  return id === 'memory' ? memoryGame(g) : luckGame(g);
}

// ---------- Profile ----------
async function profile() {
  const mine = viewId;
  const data = await api('profile');
  if (mine !== viewId) return;
  setMe(data.user);
  const { stats } = data;
  let avatar = me.avatar;
  const avatars = cfg.avatars.map(a => h('button', { type: 'button', class: a === avatar ? 'on' : '',
    onclick: e => { avatar = a; avatars.forEach(b => b.classList.remove('on')); e.currentTarget.classList.add('on'); } }, a));
  const name = field('Display name', { value: me.displayName, maxLength: 24 });
  const bio = field('Bio', { tag: 'textarea', value: me.bio, maxLength: 160, rows: 2 });
  bio.lastChild.value = me.bio;
  const cur = field('Current password', { type: 'password', autocomplete: 'current-password' });
  const next = field('New password (8+ characters)', { type: 'password', autocomplete: 'new-password' });
  const lim = field('Daily bet limit in credits (empty = none)', { type: 'number', min: 0, value: me.dailyLimit === null ? '' : String(me.dailyLimit) });
  const days = h('select', null, [[1, '24 hours'], [7, '7 days'], [30, '30 days']].map(([v, t]) => h('option', { value: String(v) }, t)));
  const done = msg => r => { setMe(r.user); toast(msg); route(); };

  addToPage(
    h('div', { class: 'row' }, h('span', { class: 'avatar' }, me.avatar), h('div', null, h('h1', { style: 'margin:0' }, me.displayName),
      h('span', { class: 'mute' }, `@${me.username} · joined ${new Date(me.createdAt).toLocaleDateString()}`))),
    h('p', null, me.bio),
    me.mustChange ? h('p', { class: 'panel loss' }, 'You are using a temporary password. Change it below.') : null,
    h('div', { class: 'grid' }, stat('Balance', fmt(me.balance)), stat('Games played', fmt(stats.plays)), stat('Total bet', fmt(stats.wagered)),
      stat('Net result', fmt(stats.returned - stats.wagered)), stat('Best single win', fmt(stats.best))),
    h('div', { class: 'grid', style: 'margin-top:16px' },
      h('form', { class: 'panel stack', onsubmit: act(async () => done('Profile saved')(await api('profile', { displayName: name.lastChild.value, bio: bio.lastChild.value, avatar }))) },
        h('h3', null, 'Edit profile'), h('div', { class: 'row avatars' }, avatars), name, bio, h('button', { class: 'primary' }, 'Save profile')),
      h('form', { class: 'panel stack', onsubmit: act(async () => done('Password changed')(await api('password', { current: cur.lastChild.value, next: next.lastChild.value }))) },
        h('h3', null, 'Password'), cur, next, h('button', null, 'Change password')),
      h('div', { class: 'panel stack' }, h('h3', null, 'Play controls'),
        h('p', { class: 'mute' }, `Bet in the last 24 hours: ${fmt(me.wageredToday)}. Lower limits apply at once; raising or removing one takes 24 hours.` +
          (me.pendingAt ? ` Pending: ${me.pendingLimit === null ? 'no limit' : fmt(me.pendingLimit)} from ${when(me.pendingAt)}.` : '')),
        lim, h('button', { onclick: act(async () => done('Limit saved')(await api('limit', { limit: lim.lastChild.value === '' ? null : Number(lim.lastChild.value) }))) }, 'Save limit'),
        me.breakUntil > Date.now() ? h('p', { class: 'loss' }, `On a break until ${when(me.breakUntil)}.`) : null,
        h('label', null, 'Take a break from betting', days),
        h('button', { onclick: act(async () => { if (confirm('Start the break? It cannot be cancelled.')) done('Break started')(await api('break', { days: Number(days.value) })); }) }, 'Start break'))),
    h('div', { class: 'panel', style: 'margin-top:16px' }, h('h3', null, 'Recent games'),
      table(['When', 'Game', 'Bet', 'Result'], data.bets.map(b => [when(b.created_at), gameName(b.game), fmt(b.bet), signed(b.payout - b.bet)]))),
    h('div', { class: 'panel', style: 'margin-top:16px' }, h('h3', null, 'Credit history'),
      table(['When', 'Reason', 'Change', 'Balance'], data.ledger.map(l => [when(l.created_at), l.reason, signed(l.amount), fmt(l.balance_after)]))));
}

async function leaders() {
  const mine = viewId;
  const { rows } = await api('leaderboard');
  if (mine !== viewId) return;
  addToPage(h('h1', null, 'This week’s leaders'), h('div', { class: 'panel' },
    table(['#', 'Player', 'Games', 'Net'], rows.map((r, i) => [i + 1, `${r.avatar} ${r.name}`, fmt(r.plays), signed(r.net)]))));
}

// ---------- Admin ----------
const TABS = { overview: 'Overview', users: 'Users', games: 'Games', bets: 'Bet log', settings: 'Settings', audit: 'Audit log' };

async function admin(tab = 'overview', userId) {
  if (me?.role !== 'admin') return addToPage(h('h1', null, 'Admins only'));
  if (me.mustChange) { location.hash = '#/profile'; return toast('Change your temporary password first.'); }
  const mine = viewId;
  const body = h('div', { class: 'stack' });
  addToPage(h('h1', null, 'Admin dashboard'),
    h('div', { class: 'row', style: 'margin-bottom:16px' }, Object.entries(TABS).map(([k, t]) => h('a', { class: 'btn' + (k === tab ? ' primary' : ''), href: `#/admin/${k}` }, t))), body);
  const get = async url => { const d = await api(url); if (mine !== viewId) throw new Error('Page changed'); return d; };
  const post = async (url, data, msg) => { await api(url, data); toast(msg); cfg = await api('config'); setMe((await api('me')).user); route(); };

  if (tab === 'overview') {
    const d = await get('admin/overview'), t = d.totals;
    const peak = Math.max(1, ...d.daily.map(x => Math.abs(x.house)));
    body.append(
      h('div', { class: 'grid' }, stat('Players', fmt(t.players)), stat('Active in 24 h', fmt(t.active24h)), stat('Suspended', fmt(t.banned)),
        stat('Credits held by players', fmt(t.credits)), stat('Bets placed', fmt(t.bets)), stat('Credits wagered', fmt(t.wagered)),
        stat('House result', fmt(t.wagered - t.paid))),
      h('div', { class: 'panel' }, h('h3', null, 'House result by day (last 14 days, UTC)'),
        d.daily.length ? h('div', { class: 'chart' }, d.daily.map(x => h('div', { class: x.house < 0 ? 'neg' : '', title: `${x.day}: ${fmt(x.house)} from ${x.bets} bets`, style: `height:${Math.abs(x.house) / peak * 100}%` }))) : h('p', { class: 'mute' }, 'No bets yet.'),
        table(['Day', 'Bets', 'Wagered', 'House'], d.daily.slice().reverse().map(x => [x.day, fmt(x.bets), fmt(x.wagered), signed(x.house)]))),
      h('div', { class: 'panel' }, h('h3', null, 'By game'),
        table(['Game', 'Bets', 'Wagered', 'Paid', 'Actual return'], d.games.map(g => [g.name, fmt(g.bets), fmt(g.wagered), fmt(g.paid), g.wagered ? (100 * g.paid / g.wagered).toFixed(1) + '%' : '—']))));
  } else if (tab === 'users' && userId) {
    const d = await get(`admin/users/${userId}`), u = d.user, url = `admin/users/${userId}`;
    const amount = field('Amount (negative removes)', { type: 'number', step: 1 }), reason = field('Reason', { maxLength: 80 });
    const pass = field('New temporary password', { type: 'text', minLength: 8 });
    const self = u.id === me.id;
    body.append(h('a', { href: '#/admin/users' }, '← All users'),
      h('h2', null, `${u.avatar} ${u.displayName} (@${u.username})`),
      h('div', { class: 'grid' }, stat('Balance', fmt(u.balance)), stat('Games', fmt(d.stats.plays)), stat('Total bet', fmt(d.stats.wagered)), stat('Net result', fmt(d.stats.returned - d.stats.wagered))),
      h('p', null, `Role: ${u.role} · Status: ${d.banned ? 'suspended' : 'active'}`),
      h('div', { class: 'grid' },
        h('form', { class: 'panel stack', onsubmit: act(() => post(url, { action: 'credits', amount: Number(amount.lastChild.value), reason: reason.lastChild.value }, 'Credits updated')) },
          h('h3', null, 'Adjust credits'), amount, reason, h('button', { class: 'primary' }, 'Apply')),
        self ? h('div', { class: 'panel' }, 'This is your own account. Role, suspension and password reset are disabled here.') : h('div', { class: 'panel stack' },
          h('h3', null, 'Account'),
          h('button', { class: 'danger', onclick: act(() => confirm(`${d.banned ? 'Reinstate' : 'Suspend'} ${u.username}?`) && post(url, { action: 'ban', value: !d.banned }, 'Saved')) }, d.banned ? 'Reinstate account' : 'Suspend account'),
          h('button', { onclick: act(() => confirm('Change this user’s role?') && post(url, { action: 'role', value: u.role === 'admin' ? 'player' : 'admin' }, 'Role changed')) }, u.role === 'admin' ? 'Remove admin rights' : 'Make admin'),
          pass, h('button', { onclick: act(() => post(url, { action: 'password', value: pass.lastChild.value }, 'Password reset')) }, 'Reset password'))),
      h('div', { class: 'panel' }, h('h3', null, 'Credit history'), table(['When', 'Reason', 'Change', 'Balance'], d.ledger.map(l => [when(l.created_at), l.reason, signed(l.amount), fmt(l.balance_after)]))));
  } else if (tab === 'users') {
    const list = h('div', { class: 'panel' }), search = h('input', { placeholder: 'Search by username or name', 'aria-label': 'Search users' });
    let seq = 0;
    const load = async () => {
      const n = ++seq;
      const d = await get('admin/users?q=' + encodeURIComponent(search.value));
      if (n !== seq) return;
      list.replaceChildren(table(['User', 'Name', 'Role', 'Balance', 'Status'], d.users.map(u => [
        h('a', { href: `#/admin/users/${u.id}` }, u.username), `${u.avatar} ${u.display_name}`, u.role, fmt(u.balance), u.banned ? 'Suspended' : 'Active'])));
    };
    search.addEventListener('input', act(load));
    body.append(search, list); await load();
  } else if (tab === 'games') {
    const d = await get('admin/overview');
    body.append(h('p', { class: 'mute' }, 'Payout % scales winnings. 100% is the listed paytable.'), h('div', { class: 'grid' }, d.games.map(g => {
      const on = h('input', { type: 'checkbox', checked: g.enabled });
      const min = field('Minimum bet', { type: 'number', value: String(g.minBet), min: 1 });
      const max = field('Maximum bet', { type: 'number', value: String(g.maxBet), min: 1 });
      const pct = field('Payout % (50–100)', { type: 'number', value: String(g.payoutPct), min: 50, max: 100 });
      return h('form', { class: 'panel stack', onsubmit: act(() => post('admin/games', { id: g.id, enabled: on.checked, minBet: Number(min.lastChild.value), maxBet: Number(max.lastChild.value), payoutPct: Number(pct.lastChild.value) }, `${g.name} saved`)) },
        h('h3', null, g.name), h('p', { class: 'mute' }, g.baseRtp === null ? 'Return depends on the player’s skill (about 95% with perfect recall).' : `Expected return: ${(g.baseRtp * g.payoutPct).toFixed(1)}%`),
        h('label', { class: 'check' }, on, 'Game is open'), min, max, pct, h('button', { class: 'primary' }, 'Save'));
    })));
  } else if (tab === 'bets') {
    const d = await get('admin/bets');
    body.append(h('div', { class: 'panel' }, table(['#', 'When', 'Player', 'Game', 'Bet', 'Paid', 'Outcome'],
      d.bets.map(b => [b.id, when(b.created_at), b.username, gameName(b.game), fmt(b.bet), fmt(b.payout), b.detail]))));
  } else if (tab === 'settings') {
    cfg = await get('config');
    const start = field('Welcome credits', { type: 'number', min: 0, value: String(cfg.startCredits) });
    const bonus = field('Daily bonus (0 turns it off)', { type: 'number', min: 0, value: String(cfg.dailyBonus) });
    const note = field('Announcement banner', { value: cfg.announcement, maxLength: 200 });
    const open = h('input', { type: 'checkbox', checked: cfg.registrationOpen });
    body.append(h('form', { class: 'panel stack narrow', onsubmit: act(() => post('admin/settings', { startCredits: Number(start.lastChild.value), dailyBonus: Number(bonus.lastChild.value), announcement: note.lastChild.value, registrationOpen: open.checked }, 'Settings saved')) },
      start, bonus, note, h('label', { class: 'check' }, open, 'Allow new registrations'), h('button', { class: 'primary' }, 'Save settings')));
  } else if (tab === 'audit') {
    const d = await get('admin/audit');
    body.append(h('div', { class: 'panel' }, table(['When', 'Admin', 'Action', 'Detail'], d.rows.map(r => [when(r.created_at), r.admin, r.action, r.detail]))));
  }
}

// ---------- Router ----------
async function route() {
  const mine = ++viewId;
  const [page = '', a, b] = location.hash.replace(/^#\/?/, '').split('/');
  try {
    const fresh = await api('config');
    const session = await api('me');
    if (mine !== viewId) return;
    cfg = fresh; setMe(session.user);
    const notice = document.getElementById('notice');
    notice.textContent = cfg.announcement; notice.hidden = !cfg.announcement;
    view.replaceChildren();
    if (page === 'login') authPage(false);
    else if (page === 'register') authPage(true);
    else if (page === 'play') await play(a);
    else if (page === 'profile') me ? await profile() : authPage(false);
    else if (page === 'leaders') await leaders();
    else if (page === 'admin') await admin(a, b);
    else lobby();
  } catch (e) { if (mine === viewId) toast(e.message); }
}
addEventListener('hashchange', route);
route();
