# SyncChess — Simultaneous Chess

[Русский](README.ru.md) · [Architecture](ARCHITECTURE.md) · [Third-Party Licenses](THIRD_PARTY_LICENSES.md)

**SyncChess** is an open-source, installable PWA for **simultaneous-turn chess**: both players view the same position, lock their moves in secret, and execute both moves together with deterministic collision, dodge, dual en passant, and optional variant rules — eliminating first-move advantage.

---

## Features

- **5 Game Modes**
  - **Sandbox** — test both sides on one screen with optional move reveal.
  - **Hotseat** — local two-player match with pass-and-play privacy curtain and auto-flip.
  - **vs Bot** — offline AI running inside a browser **Web Worker** (zero server required).
  - **Chess960 (Fischer Random)** — full Scharnagl generator (all 960 symmetric positions, Shredder-FEN, king-onto-rook or `g`/`c` castling) playable against Bot, Hotseat, Sandbox, or Online.
  - **Online** — centralized WebSocket server with quick matchmaking, private friend rooms by 6-character code (`?room=CODE`), secret server-side move staging, disconnect/reload (`F5`) recovery, and **server-side Bot** matches.
- **Built-in Simultaneous Chess AI** (`@syncchess/engine`)
  - Four difficulties: **Beginner**, **Amateur**, **Strong**, **Master**.
  - Zero-overhead `resolveRoundFast`, symmetric tapered MG/EG evaluation (material, PSTs, pawn structure, king safety, mobility, hanging/attacked piece awareness), **Regret Matching+ (CFR+)** Nash equilibrium solver, iterative-deepening matrix search with Zobrist TT, and a curated simultaneous-chess opening book.
  - Drop-in external engine adapter via `BOT_ENGINE_URL` (e.g., for a standalone Rust/C++ HTTP microservice) with automatic fallback to the local TS engine.
- **Mobile-first PWA**
  - Edge-to-edge board on phones, locked `100dvh` in-game screen with zero scroll, compact move ticker, bottom action bar, and slide-over drawer for Journal / Rules / Settings.
  - Installable on desktop and mobile via `manifest.webmanifest` + Service Worker (`sw.js`).
- **Bilingual UI**: **English** (default) and **Russian** (`Settings → Language`).

---

## Simultaneous Rules & Optional Variants

- **Collisions**: Two pieces landing on the same square or colliding head-on along a line destroy each other. *Exception:* a king intercepts a pawn advancing straight ahead.
- **Dodges**: If a target piece leaves its square on the same round, the capture misses. Knights jump without colliding.
- **Clocks**: Simultaneous countdown starts on Round 2 (after both players make their first move).
- **Optional Rules** (configurable before starting a match):
  1. **Delayed king attack** — when strictly one side attacks the enemy king, the opponent moves first; a captured or blocked attacker is cancelled.
  2. **Head-on swap** — on a direct square swap (`A→B` and `B→A`): *Both die*, *Bounce* (returns pieces home and enforces a mandatory 1-round **Ko rule** forbidding recapture of bounced squares), or *Swap* (safe exchange).
  3. **Self-capture threatened** — capture your own threatened piece (except the king). In a 3-piece clash: *All 3 die* or *2 die (attacker lives)*.
  4. **Cancel move before reply** — withdraw your tentative move while the opponent hasn't answered yet.

---

## Monorepo Structure

```text
packages/
  core/          # Pure TS simultaneous chess rules, Chess960, FEN, Zobrist, notation
  engine/        # Pure TS simultaneous AI (eval, CFR+ Nash search, opening book, Web Worker)
  proto/         # Shared WebSocket packet types & transports
apps/
  web/           # Static Vite web app & PWA (builds to apps/web/dist/)
  server/        # Headless Node.js WebSocket game server (+ Dockerfile)
tests/           # Vitest suite (core, Chess960, bot engine, WS server)
```

---

## Quick Start

**Requirements:** Node.js 22+

```bash
npm install

# Run all 30 tests
npm test

# Typecheck & build static web app (apps/web/dist/)
npm run build

# Start web dev server (http://localhost:5173)
npm run dev

# Start dedicated WebSocket server (ws://0.0.0.0:8080)
npm run server
```

See [`.env.example`](.env.example) for optional environment variables (`HOST`, `PORT`, `BOT_ENGINE_URL`, `VITE_DEFAULT_SERVER_URL`).

---

## Deployment

### Static Web App (`apps/web/dist/`)
`apps/web/dist/` is completely self-contained (`base: './'`) and ready for Cloudflare Pages, Vercel, Netlify, GitHub Pages, or any static host.
- Build command: `npm run build`
- Output directory: `apps/web/dist`

### Dedicated WebSocket Server (Docker)
```bash
docker build -f apps/server/Dockerfile -t syncchess-server .
docker run -d -p 8080:8080 --name syncchess-server syncchess-server
```

*(Note: Automatic PWA install prompts require HTTPS or `localhost`.)*

---

## Keyboard Shortcuts

- `Esc` — clear selection / close drawer / cancel tentative move / go back
- `Space` — open curtain (Hotseat) / confirm staged move
- `F` — flip board
- `Ctrl+Z` / `Ctrl+Y` — undo / redo round (Sandbox & Hotseat)
- `←` / `→` — step through round history

---

## License

SyncChess is licensed under the **GNU Affero General Public License v3.0** — see [`LICENSE`](LICENSE).
Any modified version operated as a network service must publish its corresponding source code under AGPLv3.

Third-party assets (`cburnett` SVGs, `Google Sans Flex`, Lichess sound pack) remain under their respective licenses — see [`THIRD_PARTY_LICENSES.md`](THIRD_PARTY_LICENSES.md).
