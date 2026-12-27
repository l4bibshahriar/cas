'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../server');
const G = require('../games');

test('whole site', async t => {
  const app = createApp({ dbFile: ':memory:' });
  const creds = app.ensureAdmin();
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  t.after(() => app.server.close());
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const client = () => {
    let cookie = '';
    return async (url, body, status = 200) => {
      const res = await fetch(base + '/api/' + url, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: cookie },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const set = res.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const data = await res.json();
      assert.equal(res.status, status, `${url}: ${data.error}`);
      return data;
    };
  };
  const player = client(), admin = client();

  await t.test('register, login, profile', async () => {
    await player('register', { username: 'sam', password: 'password123', adult: false }, 400);
    const r = await player('register', { username: 'sam', password: 'password123', adult: true });
    assert.equal(r.user.balance, 1000);
    await client()('register', { username: 'SAM', password: 'password123', adult: true }, 409);
    await client()('login', { username: 'sam', password: 'wrong-password' }, 401);
    const p = await player('profile', { displayName: 'Sam <b>', avatar: '🦊', bio: 'hi' });
    assert.equal(p.user.displayName, 'Sam <b>');
    await player('bonus', {});
    await player('bonus', {}, 400);
  });

  await t.test('all five luck games keep the balance consistent', async () => {
    const choices = { slots: {}, wheel: {}, roulette: { type: 'red' }, dice: { target: 50 }, coin: { side: 'heads' } };
    for (const [game, choice] of Object.entries(choices)) {
      const before = (await player('me')).user.balance;
      const r = await player('play', { game, bet: 10, choice });
      assert.equal(r.user.balance, before - 10 + r.payout, game);
    }
    for (const bet of [-10, 0, 1.5, '10', 1e9]) await player('play', { game: 'coin', bet, choice: { side: 'heads' } }, 400);
    await player('play', { game: 'roulette', bet: 10, choice: { type: 'number', number: 37 } }, 400);
    await player('play', { game: '__proto__', bet: 10 }, 404);
  });

  await t.test('memory match: hidden deck, solving pays, forfeit loses', async () => {
    const start = await player('memory/start', { bet: 100 });
    assert.ok(start.round.cards.every(c => c === null));
    await player('memory/start', { bet: 100 }, 409);
    const id = (await player('me')).user.id;
    const { deck } = JSON.parse(app.db.prepare('SELECT state FROM rounds WHERE user_id=?').get(id).state);
    let last;
    for (const face of G.MEMORY.faces)
      for (const i of deck.map((f, i) => (f === face ? i : -1)).filter(i => i >= 0))
        last = await player('memory/flip', { index: i });
    assert.deepEqual([last.result.won, last.result.moves, last.result.payout], [true, 8, 300]);
    await player('memory/start', { bet: 50 });
    const before = (await player('me')).user.balance;
    await player('memory/forfeit', {});
    assert.equal((await player('me')).user.balance, before);
  });

  await t.test('limits and breaks', async () => {
    await player('limit', { limit: 0 });
    await player('play', { game: 'slots', bet: 10 }, 403);
    const r = await player('limit', { limit: null });
    assert.equal(r.user.dailyLimit, 0);
    assert.ok(r.user.pendingAt > Date.now());
  });

  await t.test('admin dashboard', async () => {
    await player('admin/overview', undefined, 403);
    await client()('admin/overview', undefined, 401);
    await admin('login', creds);
    await admin('admin/overview', undefined, 403); // temporary password
    await admin('password', { current: creds.password, next: 'a-new-password' });
    const o = await admin('admin/overview');
    assert.equal(o.games.length, 6);
    assert.ok(o.totals.bets >= 7);
    const sam = (await admin('admin/users?q=sam')).users[0];
    await admin(`admin/users/${sam.id}`, { action: 'credits', amount: 500, reason: 'gift' });
    await admin(`admin/users/${sam.id}`, { action: 'credits', amount: -999999 }, 400);
    assert.equal((await admin(`admin/users/${sam.id}`)).user.balance, sam.balance + 500);
    await admin('admin/games', { id: 'coin', enabled: false, minBet: 10, maxBet: 500, payoutPct: 90 });
    await admin('admin/settings', { startCredits: 50, dailyBonus: 0, announcement: 'Hi', registrationOpen: false });
    await client()('register', { username: 'new_one', password: 'password123', adult: true }, 403);
    await admin('admin/bets');
    assert.ok((await admin('admin/audit')).rows.length >= 3);
    await admin(`admin/users/${sam.id}`, { action: 'ban', value: true });
    await player('profile', undefined, 401);
    await player('login', { username: 'sam', password: 'password123' }, 403);
    const meId = (await admin('me')).user.id;
    await admin(`admin/users/${meId}`, { action: 'ban', value: true }, 400);
  });
});
