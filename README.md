# Velvet Ace

A play-money casino website. Credits have no cash value: there is no deposit, withdrawal or payment code.

## Run it
Needs Node.js 22.13 or newer. No `npm install` — there are no dependencies.

    node server.js

Open http://localhost:3000. On the first run the terminal prints the **admin password, once**.
Sign in as `admin`, change the password when asked, then open **Admin**.
Lost it? `node server.js --reset-admin`. Run the tests with `npm test`.

## What is inside
- **Luck games:** Lucky Reels, Roulette, Roll Under (dice), Coin Flip, Fortune Wheel
- **Skill game:** Memory Match (fewer moves pays more; the deck stays on the server)
- **Profile:** avatar, name, bio, password, stats, game and credit history, daily bonus, bet limit, breaks
- **Admin:** overview and daily house result, user search, credit adjustments, suspend, roles, password reset,
  per-game open/closed, bet limits and payout %, welcome credits, bonus, announcement, registration, bet and audit logs
- **Leaderboard:** last 7 days

## Settings (environment variables)
| Name | Default | Meaning |
|---|---|---|
| PORT | 3000 | Port |
| HOST | 127.0.0.1 | Set to 0.0.0.0 to accept other machines |
| DB_FILE | data/casino.db | Database file (back this up) |
| ADMIN_PASSWORD | random | Used only when the admin is created or reset |
| COOKIE_SECURE | off | Set to 1 when served over HTTPS |
| TRUST_PROXY | off | Set to 1 behind a reverse proxy, so rate limits see real addresses |

## Putting it online
Use any host that runs Node and keeps files on disk, behind HTTPS, with `HOST=0.0.0.0 COOKIE_SECURE=1 TRUST_PROXY=1`.
Run a single instance (SQLite, in-memory rate limits).

Accepting real money would need a gambling licence, age and identity checks, certified random numbers
and payment handling. None of that is here.
