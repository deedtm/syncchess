# SyncChess Architecture

SyncChess is structured as a strict **npm workspaces monorepo** separating pure game rules, simultaneous-move AI, wire protocol, headless game server, and thin web client.

```text
packages/
  core/                      # @syncchess/core — zero DOM/Node/network dependencies
    types.ts                 # RuleConfig, Move, EventFlags, GameResult, BoardSnapshot
    zobrist.ts               # Deterministic SplitMix64 BigInt Zobrist hashing (incl. Ko-ban)
    board.ts                 # BoardState, FEN / Shredder-FEN, dual epSquare, koBanSquare, castleRookFile
    chess960.ts              # Official Scharnagl 960 generator (IDs 0..959)
    movegen.ts               # Legal move generator (classic & Chess960 castling, 8c self-capture, Ko-ban)
    notation.ts              # SAN + English & Russian event/result formatters
    resolver.ts              # Shared deterministic resolver (resolveRound & resolveRoundFast)
    session.ts               # GameSession history, undo/redo, threefold repetition

  engine/                    # @syncchess/engine — zero DOM/Node dependencies
    types.ts                 # BotDifficulty, BotThinkRequest, BotThinkResult, BotEngine interface
    eval.ts                  # Symmetric tapered MG/EG eval + mobility, king safety, hanging pieces
    openingBook.ts           # Weighted rule-validated simultaneous opening book
    search.ts                # Regret Matching+ (CFR+), iterative-deepening matrix Nash search + TT
    browserWorker.ts         # Web Worker entrypoint for offline vs Bot mode
    index.ts                 # BrowserWorkerBotEngine + re-exports

  proto/                     # @syncchess/proto — client ↔ server contract
    packets.ts               # ClientPacket & ServerPacket unions
    transport.ts             # LocalIntegratedTransport & WebSocketTransport

apps/
  server/                    # @syncchess/server — headless Node.js WebSocket server
    botEngine.ts             # LocalServerBotEngine + RemoteHttpBotEngine (BOT_ENGINE_URL)
    index.ts                 # Matchmaking, private rooms, secret staging, clocks, rejoin, server bot
    Dockerfile               # Production container image

  web/                       # @syncchess/web — thin Vite PWA client
    index.html               # HTML shell & native <dialog> modals
    public/                  # Static assets (cburnett SVGs, MP3s, GoogleSansFlex.ttf, PWA icons, sw.js)
    src/
      i18n.ts                # English (default) & Russian dictionaries + error localization
      state/settings.ts      # Persisted preferences & custom server profiles
      audio/soundManager.ts  # Preloaded Lichess audio cues
      ui/boardView.ts        # Vector board, drag & drop, animations, mobile bars
      ui/panelView.ts        # Lobby, config, online hub, help, in-game tabs & mobile drawer
      ui/dialogs.ts          # Promotion, game-over, and server selector modals
      styles/*.css           # CSS cascade layers, OKLCH tokens, light-dark(), responsive rules

tests/
  engine.test.ts             # 30 Vitest tests (core, 8a/8b+Ko/8c, Chess960, bot, WS server)
```

## Move Secrecy Guarantee (Online)

`apps/server/index.ts` keeps `pendingWhite` and `pendingBlack` strictly private inside each room:
- When the first player submits a move, the server validates it with `@syncchess/core`, stores it privately, and sends only `{ type: "opponent_locked", side }` to the opponent.
- No move coordinates leave the server until both players submit.
- Once both moves are locked, the server atomically resolves the round and broadcasts identical `round_resolved` packets.

## External Engine Plug-in (`BOT_ENGINE_URL`)

Setting `BOT_ENGINE_URL` (e.g. `http://127.0.0.1:9000/think`) switches the server to `RemoteHttpBotEngine` (`POST` JSON `BotThinkRequest` → JSON `BotThinkResult`) with automatic validation via `validateMove` and graceful fallback to `LocalServerBotEngine` on errors or timeouts.
