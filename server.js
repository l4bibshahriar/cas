'use strict';
const http = require('node:http');
const crypto = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { openDb } = require('./db');
const G = require('./games');

const DAY = 86400000;
const SESSION_MS = 7 * DAY;
const AVATARS = ['🎩','🦊','🐯','🦁','🐼','🐸','🦄','🐲','👑','🍀','🌙','🚀'];
const NAMES = { ...Object.fromEntries(Object.entries(G.LUCK).map(([k, v]) => [k, v.name])), memory: G.MEMORY.name };

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const fail = (status, message) => { throw new HttpError(status, message); };
const int = (v, min, max, label) =>
  Number.isInteger(v) && v >= min && v <= max ? v : fail(400, `${label} must be a whole number from ${min} to ${max}.`);

const hashPassword = (password, salt) => crypto.scryptSync(password, salt, 64).toString('hex');
const tokenHash = t => crypto.createHash('sha256').update(t).digest('hex');
const checkPassword = p =>
  typeof p === 'string' && p.length >= 8 && p.length <= 100 ? p : fail(400, 'Password must be 8 to 100 characters.');

function createApp({ dbFile = path.join(__dirname, 'data', 'casino.db'), rng } = {}) {
  const db = openDb(dbFile);
  const q = (sql, ...a) => db.prepare(sql).get(...a);
  const all = (sql, ...a) => db.prepare(sql).all(...a);
  const run = (sql, ...a) => db.prepare(sql).run(...a);
  // All handlers are synchronous, so a transaction can never interleave with another request.
  const tx = fn => {
    db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
  };
  const setting = k => q('SELECT value FROM settings WHERE key=?', k).value;
  const audit = (admin, action, detail) =>
    run('INSERT INTO audit(admin,action,detail,created_at) VALUES(?,?,?,?)', admin.username, action, detail, Date.now());

  /** The only place balances change: every movement is recorded in the ledger. */
  function move(userId, amount, reason) {
    const { balance } = q('SELECT balance FROM users WHERE id=?', userId);
    const next = balance + amount;
    if (next < 0) fail(400, 'Not enough credits.');
    run('UPDATE users SET balance=? WHERE id=?', next, userId);
    run('INSERT INTO ledger(user_id,amount,reason,balance_after,created_at) VALUES(?,?,?,?,?)', userId, amount, reason, next, Date.now());
    return next;
  }

  function createUser(username, password, role = 'player', mustChange = 0) {
    const salt = crypto.randomBytes(16).toString('hex');
    const id = Number(run(
      'INSERT INTO users(username,salt,pass,role,display_name,must_change,created_at) VALUES(?,?,?,?,?,?,?)',
      username, salt, hashPassword(password, salt), role, username, mustChange, Date.now()).lastInsertRowid);
    if (role === 'player') move(id, Number(setting('start_credits')), 'Welcome credits');
    return id;
  }

  function setPassword(userId, password, mustChange = 0) {
    const salt = crypto.randomBytes(16).toString('hex');
    run('UPDATE users SET salt=?, pass=?, must_change=? WHERE id=?', salt, hashPassword(password, salt), mustChange, userId);
  }

  /** First run: create the admin with a random password (or ADMIN_PASSWORD). */
  function ensureAdmin(reset = false) {
    const existing = q("SELECT id, username FROM users WHERE username='admin'");
    if (!reset && q("SELECT 1 FROM users WHERE role='admin' AND banned=0")) return null;
    const password = process.env.ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
    checkPassword(password);
    tx(() => {
      if (existing) {
        setPassword(existing.id, password, 1);
        run("UPDATE users SET role='admin', banned=0 WHERE id=?", existing.id);
        run('DELETE FROM sessions WHERE user_id=?', existing.id);
      } else createUser('admin', password, 'admin', 1);
    });
    return { username: 'admin', password };
  }

  function applyPendingLimit(u) {
    if (u.pending_at && u.pending_at <= Date.now()) {
      run('UPDATE users SET daily_limit=pending_limit, pending_limit=NULL, pending_at=NULL WHERE id=?', u.id);
      return q('SELECT * FROM users WHERE id=?', u.id);
    }
    return u;
  }
  const wageredToday = id =>
    q('SELECT COALESCE(SUM(bet),0) v FROM bets WHERE user_id=? AND created_at>?', id, Date.now() - DAY).v +
    (q('SELECT bet FROM rounds WHERE user_id=?', id)?.bet || 0);

  function me(u) {
    u = applyPendingLimit(q('SELECT * FROM users WHERE id=?', u.id));
    return {
      id: u.id, username: u.username, role: u.role, balance: u.balance, displayName: u.display_name,
      avatar: u.avatar, bio: u.bio, createdAt: u.created_at, mustChange: !!u.must_change,
      dailyLimit: u.daily_limit, pendingLimit: u.pending_limit, pendingAt: u.pending_at, breakUntil: u.break_until,
      wageredToday: wageredToday(u.id), nextBonusAt: u.last_bonus + DAY,
    };
  }

  function takeBet(user, gameId, bet) {
    const cfg = q('SELECT * FROM games WHERE id=?', gameId);
    if (!cfg.enabled) fail(403, 'This game is closed right now.');
    const u = applyPendingLimit(user);
    if (u.break_until > Date.now()) fail(403, `You are on a break until ${new Date(u.break_until).toUTCString()}.`);
    int(bet, cfg.min_bet, cfg.max_bet, 'Bet');
    if (u.daily_limit != null && wageredToday(u.id) + bet > u.daily_limit)
      fail(403, 'This bet would pass your daily limit.');
    move(u.id, -bet, `Bet: ${NAMES[gameId]}`);
    return cfg;
  }

  function settle(userId, gameId, bet, payout, detail) {
    if (payout > 0) move(userId, payout, `Win: ${NAMES[gameId]}`);
    run('INSERT INTO bets(user_id,game,bet,payout,detail,created_at) VALUES(?,?,?,?,?,?)',
      userId, gameId, bet, payout, JSON.stringify(detail), Date.now());
  }

  // ----- Memory Match round handling -----
  function endMemory(userId, round, state, won) {
    const moves = state.moves;
    const multiplier = won ? G.MEMORY.multiplier(moves) : 0;
    const payout = G.payoutFor(round.bet, multiplier, round.pct);
    run('DELETE FROM rounds WHERE user_id=?', userId);
    settle(userId, 'memory', round.bet, payout, { moves, won, multiplier });
    return { done: true, won, multiplier, payout, moves };
  }
  function activeRound(userId) {
    const round = q('SELECT * FROM rounds WHERE user_id=?', userId);
    if (!round) return null;
    const state = JSON.parse(round.state);
    if (round.expires <= Date.now()) { tx(() => endMemory(userId, round, state, false)); return null; }
    return { round, state };
  }
  // The deck never leaves the server; only matched and currently flipped cards are visible.
  const publicRound = ({ round, state }) => ({
    bet: round.bet, moves: state.moves, maxMoves: G.MEMORY.maxMoves, expires: round.expires,
    cards: state.deck.map((f, i) => (state.matched.includes(i) || state.first === i ? f : null)),
    matched: state.matched, first: state.first,
  });

  // ----- Routes -----
  const routes = [];
  const route = (method, pattern, access, handler) =>
    routes.push({ method, re: new RegExp('^' + pattern.replace(/:id/g, '(\\d+)') + '$'), access, handler });

  const attempts = new Map(); // simple in-memory rate limit
  function limit(key, max, windowMs) {
    const now = Date.now();
    if (attempts.size > 5000) for (const [k, v] of attempts) if (v.reset < now) attempts.delete(k);
    let a = attempts.get(key);
    if (!a || a.reset < now) attempts.set(key, (a = { n: 0, reset: now + windowMs }));
    if (++a.n > max) fail(429, 'Too many attempts. Wait a few minutes and try again.');
  }

  function startSession(res, req, userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    run('DELETE FROM sessions WHERE expires<?', Date.now());
    run('INSERT INTO sessions VALUES(?,?,?)', tokenHash(token), userId, Date.now() + SESSION_MS);
    const secure = process.env.COOKIE_SECURE === '1' ? '; Secure' : '';
    res.setHeader('Set-Cookie', `sid=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}`);
  }

  route('GET', '/api/config', 'public', () => ({
    announcement: setting('announcement'), registrationOpen: setting('registration_open') === '1',
    dailyBonus: Number(setting('daily_bonus')), startCredits: Number(setting('start_credits')), avatars: AVATARS,
    games: all('SELECT * FROM games').map(g => ({
      id: g.id, name: NAMES[g.id], enabled: !!g.enabled, minBet: g.min_bet, maxBet: g.max_bet, payoutPct: g.payout_pct })),
    paytables: {
      slots: G.SYMBOLS.map(s => [s.s, s.three]), twoCherry: G.TWO_CHERRY, wheel: G.WHEEL,
      memory: G.MEMORY.table, memorySeconds: G.MEMORY.seconds, memoryMoves: G.MEMORY.maxMoves,
    },
  }));

  route('POST', '/api/register', 'public', ({ body, req, res, ip }) => {
    limit(`reg:${ip}`, 10, 3600000);
    if (setting('registration_open') !== '1') fail(403, 'Registration is closed.');
    const { username, password, adult } = body;
    if (typeof username !== 'string' || !/^[A-Za-z0-9_]{3,20}$/.test(username)) fail(400, 'Username: 3 to 20 letters, numbers or underscores.');
    checkPassword(password);
    if (adult !== true) fail(400, 'You must confirm you are 18 or older.');
    if (q('SELECT 1 FROM users WHERE username=?', username)) fail(409, 'That username is taken.');
    const id = tx(() => createUser(username, password));
    startSession(res, req, id);
    return { user: me({ id }) };
  });

  route('POST', '/api/login', 'public', ({ body, req, res, ip }) => {
    const username = String(body.username || '').slice(0, 20);
    limit(`login:${ip}:${username.toLowerCase()}`, 8, 600000);
    limit(`login:${ip}`, 40, 600000);
    const u = q('SELECT * FROM users WHERE username=?', username);
    const given = hashPassword(String(body.password || '').slice(0, 100), u ? u.salt : 'no-such-user');
    if (!u || !crypto.timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(u.pass, 'hex'))) fail(401, 'Wrong username or password.');
    if (u.banned) fail(403, 'This account is suspended.');
    startSession(res, req, u.id);
    return { user: me(u) };
  });

  route('POST', '/api/logout', 'public', ({ token, res }) => {
    if (token) run('DELETE FROM sessions WHERE token=?', tokenHash(token));
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
    return {};
  });

  route('GET', '/api/me', 'public', ({ user }) => ({ user: user ? me(user) : null }));

  // ----- Profile -----
  route('GET', '/api/profile', 'user', ({ user }) => ({
    user: me(user),
    stats: q('SELECT COUNT(*) plays, COALESCE(SUM(bet),0) wagered, COALESCE(SUM(payout),0) returned, COALESCE(MAX(payout-bet),0) best FROM bets WHERE user_id=?', user.id),
    bets: all('SELECT game,bet,payout,created_at FROM bets WHERE user_id=? ORDER BY id DESC LIMIT 25', user.id),
    ledger: all('SELECT amount,reason,balance_after,created_at FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 25', user.id),
  }));

  route('POST', '/api/profile', 'user', ({ user, body }) => {
    const name = String(body.displayName || '').trim();
    const bio = String(body.bio || '').trim();
    if (name.length < 2 || name.length > 24) fail(400, 'Display name must be 2 to 24 characters.');
    if (bio.length > 160) fail(400, 'Bio can be up to 160 characters.');
    if (!AVATARS.includes(body.avatar)) fail(400, 'Pick an avatar from the list.');
    run('UPDATE users SET display_name=?, bio=?, avatar=? WHERE id=?', name, bio, body.avatar, user.id);
    return { user: me(user) };
  });

  route('POST', '/api/password', 'user', ({ user, body, req, res }) => {
    limit(`pw:${user.id}`, 8, 600000);
    if (hashPassword(String(body.current || '').slice(0, 100), user.salt) !== user.pass) fail(400, 'Current password is wrong.');
    checkPassword(body.next);
    if (body.next === body.current) fail(400, 'Choose a different password.');
    tx(() => { setPassword(user.id, body.next); run('DELETE FROM sessions WHERE user_id=?', user.id); });
    startSession(res, req, user.id);
    return { user: me(user) };
  });

  // Lowering a limit is immediate; raising or removing one waits 24 hours.
  route('POST', '/api/limit', 'user', ({ user, body }) => {
    const u = applyPendingLimit(user);
    const next = body.limit === null ? null : int(body.limit, 0, 1000000, 'Daily limit');
    const stricter = next !== null && (u.daily_limit === null || next <= u.daily_limit);
    if (stricter || next === u.daily_limit)
      run('UPDATE users SET daily_limit=?, pending_limit=NULL, pending_at=NULL WHERE id=?', next, u.id);
    else run('UPDATE users SET pending_limit=?, pending_at=? WHERE id=?', next, Date.now() + DAY, u.id);
    return { user: me(u) };
  });

  route('POST', '/api/break', 'user', ({ user, body }) => {
    const days = [1, 7, 30].includes(body.days) ? body.days : fail(400, 'Choose 1, 7 or 30 days.');
    run('UPDATE users SET break_until=MAX(break_until,?) WHERE id=?', Date.now() + days * DAY, user.id);
    return { user: me(user) };
  });

  route('POST', '/api/bonus', 'user', ({ user }) => tx(() => {
    const amount = Number(setting('daily_bonus'));
    if (amount <= 0) fail(403, 'The daily bonus is switched off.');
    if (user.last_bonus + DAY > Date.now()) fail(400, 'You already claimed today’s bonus.');
    run('UPDATE users SET last_bonus=? WHERE id=?', Date.now(), user.id);
    move(user.id, amount, 'Daily bonus');
    return { amount, user: me(user) };
  }));

  route('GET', '/api/leaderboard', 'public', () => ({
    rows: all(`SELECT u.display_name name, u.avatar, SUM(b.payout-b.bet) net, COUNT(*) plays
      FROM bets b JOIN users u ON u.id=b.user_id WHERE u.banned=0 AND u.role='player' AND b.created_at>?
      GROUP BY u.id ORDER BY net DESC LIMIT 10`, Date.now() - 7 * DAY),
  }));

  // ----- Games -----
  route('POST', '/api/play', 'user', ({ user, body }) => {
    const id = String(body.game);
    if (!Object.hasOwn(G.LUCK, id)) fail(404, 'Unknown game.');
    limit(`play:${user.id}`, 120, 60000);
    return tx(() => {
      const cfg = takeBet(user, id, body.bet);
      const { multiplier, outcome } = G.LUCK[id].play(body.choice || {}, rng);
      const payout = G.payoutFor(body.bet, multiplier, cfg.payout_pct);
      settle(user.id, id, body.bet, payout, outcome);
      return { outcome, payout, bet: body.bet, user: me(user) };
    });
  });

  route('GET', '/api/memory', 'user', ({ user }) => {
    const a = activeRound(user.id);
    return { round: a && publicRound(a), user: me(user) };
  });

  route('POST', '/api/memory/start', 'user', ({ user, body }) => {
    if (activeRound(user.id)) fail(409, 'You already have a round in progress.');
    return tx(() => {
      const cfg = takeBet(user, 'memory', body.bet);
      const state = { deck: G.MEMORY.deal(rng), matched: [], first: null, moves: 0 };
      const expires = Date.now() + G.MEMORY.seconds * 1000;
      run('INSERT INTO rounds VALUES(?,?,?,?,?)', user.id, body.bet, cfg.payout_pct, JSON.stringify(state), expires);
      return { round: publicRound({ round: { bet: body.bet, expires }, state }), user: me(user) };
    });
  });

  route('POST', '/api/memory/flip', 'user', ({ user, body }) => {
    const a = activeRound(user.id) || fail(409, 'No round in progress. It may have run out of time.');
    const { round, state } = a;
    const i = int(body.index, 0, 15, 'Card');
    if (state.matched.includes(i) || state.first === i) fail(400, 'That card is already face up.');
    return tx(() => {
      const save = () => run('UPDATE rounds SET state=? WHERE user_id=?', JSON.stringify(state), user.id);
      const card = { index: i, face: state.deck[i] };
      if (state.first === null) { state.first = i; save(); return { card, moves: state.moves }; }
      state.moves++;
      const match = state.deck[state.first] === state.deck[i];
      if (match) state.matched.push(state.first, i);
      state.first = null;
      const won = state.matched.length === 16;
      let result = null;
      if (won || state.moves >= G.MEMORY.maxMoves) result = endMemory(user.id, round, state, won);
      else save();
      return { card, match, moves: state.moves, result, user: me(user) };
    });
  });

  route('POST', '/api/memory/forfeit', 'user', ({ user }) => {
    const a = activeRound(user.id);
    if (a) tx(() => endMemory(user.id, a.round, a.state, false));
    return { user: me(user) };
  });

  // ----- Admin -----
  route('GET', '/api/admin/overview', 'admin', () => {
    const rtp = G.baseRtp();
    return {
      totals: {
        ...q("SELECT COUNT(*) players, COALESCE(SUM(balance),0) credits, COALESCE(SUM(banned),0) banned FROM users WHERE role='player'"),
        ...q('SELECT COUNT(*) bets, COALESCE(SUM(bet),0) wagered, COALESCE(SUM(payout),0) paid FROM bets'),
        active24h: q('SELECT COUNT(DISTINCT user_id) v FROM bets WHERE created_at>?', Date.now() - DAY).v,
      },
      daily: all(`SELECT date(created_at/1000,'unixepoch') day, COUNT(*) bets, SUM(bet) wagered, SUM(bet-payout) house
        FROM bets WHERE created_at>? GROUP BY day ORDER BY day`, Date.now() - 14 * DAY),
      games: all('SELECT * FROM games').map(g => ({
        id: g.id, name: NAMES[g.id], enabled: !!g.enabled, minBet: g.min_bet, maxBet: g.max_bet, payoutPct: g.payout_pct,
        baseRtp: rtp[g.id],
        ...q('SELECT COUNT(*) bets, COALESCE(SUM(bet),0) wagered, COALESCE(SUM(payout),0) paid FROM bets WHERE game=?', g.id),
      })),
    };
  });

  route('GET', '/api/admin/users', 'admin', ({ url }) => {
    const term = '%' + (url.searchParams.get('q') || '').slice(0, 20).replace(/[\\%_]/g, '\\$&') + '%';
    return { users: all(`SELECT id,username,display_name,avatar,role,balance,banned,created_at FROM users
      WHERE username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' ORDER BY id DESC LIMIT 100`, term, term) };
  });

  const target = id => q('SELECT * FROM users WHERE id=?', Number(id)) || fail(404, 'No such user.');

  route('GET', '/api/admin/users/:id', 'admin', ({ params }) => {
    const u = target(params[0]);
    return {
      user: me(u), banned: !!u.banned,
      stats: q('SELECT COUNT(*) plays, COALESCE(SUM(bet),0) wagered, COALESCE(SUM(payout),0) returned FROM bets WHERE user_id=?', u.id),
      ledger: all('SELECT amount,reason,balance_after,created_at FROM ledger WHERE user_id=? ORDER BY id DESC LIMIT 20', u.id),
    };
  });

  route('POST', '/api/admin/users/:id', 'admin', ({ user: admin, params, body }) => tx(() => {
    const u = target(params[0]);
    const self = u.id === admin.id;
    const kick = () => run('DELETE FROM sessions WHERE user_id=?', u.id);
    switch (body.action) {
      case 'credits': {
        const amount = int(body.amount, -1000000, 1000000, 'Amount');
        const reason = String(body.reason || '').trim().slice(0, 80) || 'Admin adjustment';
        if (!amount) fail(400, 'Amount cannot be zero.');
        move(u.id, amount, reason);
        audit(admin, 'Adjust credits', `${u.username}: ${amount > 0 ? '+' : ''}${amount} (${reason})`);
        break;
      }
      case 'ban':
        if (self) fail(400, 'You cannot suspend yourself.');
        run('UPDATE users SET banned=? WHERE id=?', body.value ? 1 : 0, u.id);
        if (body.value) kick();
        audit(admin, body.value ? 'Suspend' : 'Reinstate', u.username);
        break;
      case 'role':
        if (self) fail(400, 'You cannot change your own role.');
        if (!['player', 'admin'].includes(body.value)) fail(400, 'Unknown role.');
        run('UPDATE users SET role=? WHERE id=?', body.value, u.id);
        kick();
        audit(admin, 'Change role', `${u.username} → ${body.value}`);
        break;
      case 'password':
        if (self) fail(400, 'Change your own password from your profile.');
        setPassword(u.id, checkPassword(body.value), 1);
        kick();
        audit(admin, 'Reset password', u.username);
        break;
      default: fail(400, 'Unknown action.');
    }
    return {};
  }));

  route('POST', '/api/admin/games', 'admin', ({ user, body }) => {
    if (!Object.hasOwn(NAMES, body.id)) fail(404, 'Unknown game.');
    const min = int(body.minBet, 1, 1000000, 'Minimum bet');
    const max = int(body.maxBet, min, 1000000, 'Maximum bet');
    const pct = int(body.payoutPct, 50, 100, 'Payout percentage');
    run('UPDATE games SET enabled=?, min_bet=?, max_bet=?, payout_pct=? WHERE id=?', body.enabled ? 1 : 0, min, max, pct, body.id);
    audit(user, 'Update game', `${NAMES[body.id]}: ${body.enabled ? 'open' : 'closed'}, bet ${min}-${max}, payout ${pct}%`);
    return {};
  });

  route('POST', '/api/admin/settings', 'admin', ({ user, body }) => {
    const start = int(body.startCredits, 0, 1000000, 'Welcome credits');
    const bonus = int(body.dailyBonus, 0, 1000000, 'Daily bonus');
    const note = String(body.announcement || '').trim().slice(0, 200);
    const set = (k, v) => run('UPDATE settings SET value=? WHERE key=?', String(v), k);
    tx(() => {
      set('start_credits', start); set('daily_bonus', bonus); set('announcement', note);
      set('registration_open', body.registrationOpen ? 1 : 0);
      audit(user, 'Update settings', `welcome ${start}, bonus ${bonus}, registration ${body.registrationOpen ? 'open' : 'closed'}`);
    });
    return {};
  });

  route('GET', '/api/admin/bets', 'admin', () => ({
    bets: all(`SELECT b.id,u.username,b.game,b.bet,b.payout,b.detail,b.created_at FROM bets b
      JOIN users u ON u.id=b.user_id ORDER BY b.id DESC LIMIT 100`),
  }));
  route('GET', '/api/admin/audit', 'admin', () => ({ rows: all('SELECT * FROM audit ORDER BY id DESC LIMIT 100') }));

  // ----- HTTP plumbing -----
  const files = Object.fromEntries([
    ['/', 'index.html', 'text/html'], ['/app.js', 'app.js', 'text/javascript'], ['/style.css', 'style.css', 'text/css'],
  ].map(([url, file, type]) => [url, { type, data: readFileSync(path.join(__dirname, 'public', file)) }]));

  const readBody = req => new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 16384) { reject(new HttpError(413, 'Request too large.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString() || '{}');
        v && typeof v === 'object' && !Array.isArray(v) ? resolve(v) : reject(new HttpError(400, 'Bad request.'));
      } catch { reject(new HttpError(400, 'Bad request.')); }
    });
    req.on('error', reject);
  });

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'");
    const send = (status, data) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(data));
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && Object.hasOwn(files, url.pathname)) {
        const f = files[url.pathname];
        res.writeHead(200, { 'Content-Type': `${f.type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
        return res.end(f.data);
      }
      let match;
      const r = routes.find(x => x.method === req.method && (match = x.re.exec(url.pathname)));
      if (!r) fail(404, 'Not found.');
      let body = {};
      if (req.method === 'POST') {
        // Requiring JSON (plus SameSite=Strict) blocks cross-site form posts.
        if (!String(req.headers['content-type']).startsWith('application/json')) fail(415, 'JSON required.');
        body = await readBody(req);
      }
      const token = /(?:^|;\s*)sid=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
      const user = token && q('SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>? AND u.banned=0', tokenHash(token), Date.now());
      if (r.access !== 'public' && !user) fail(401, 'Please sign in.');
      if (r.access === 'admin' && user.role !== 'admin') fail(403, 'Admins only.');
      if (r.access === 'admin' && user.must_change) fail(403, 'Change your temporary password first (Profile page).');
      const ip = (process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-for']?.split(',').pop().trim()) || req.socket.remoteAddress;
      send(200, r.handler({ req, res, url, body, user, token, ip, params: match.slice(1) }));
    } catch (e) {
      if (!e.status) console.error(e);
      if (!res.headersSent) send(e.status || 500, { error: e.status ? e.message : 'Something went wrong.' });
    }
  });

  return { server, db, ensureAdmin };
}

if (require.main === module) {
  const app = createApp({ dbFile: process.env.DB_FILE });
  const admin = app.ensureAdmin(process.argv.includes('--reset-admin'));
  if (admin) console.log(`\n  Admin login (shown once)\n  username: ${admin.username}\n  password: ${admin.password}\n`);
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  app.server.listen(port, host, () => console.log(`Velvet Ace running at http://localhost:${port}`));
}
module.exports = { createApp };
