# Block Gun Game — Hybrid multiplayer backend

Supabase remains in use for lobby discovery/presence, chat, voice signalling and map transfer. This Node.js WebSocket service is an additional real-time game transport for player snapshots, validated hit reports, dropped-weapon events, ragdoll snapshots and room administration.

## Render deployment

This repository includes a Render Blueprint at the root. In Render choose **New → Blueprint**, connect `cfyusec/blockgungame`, and select the branch `hybrid-multiplayer-websocket`. Render will read `render.yaml` and create the WebSocket web service. Wait until its `/health` endpoint returns `ok: true`.

The service address will look like `https://blockgungame-socket.onrender.com`. In the game Multiplayer tab, enter that HTTPS address in **Game server**, then press **Save**. The client converts it to `wss://.../ws`. Each player needs the same service address once per browser/device.

## What stays on Supabase

- Room list and room presence (including the four-character room code and password hash).
- Voice chat signalling and peer setup.
- Global/team chat and radio sync.
- Custom map transfer between room participants.

## What moves through WebSocket

- Player transform snapshots and game events.
- Basic server-side movement-speed/rate checks.
- Server-side shot cadence, inventory ownership and approximate ray-to-player hit validation.
- Server-calculated damage/armor/death for validated player hit reports.
- Server-maintained Live/Dead roster, K/D, dropped weapon records and pickup-distance checks.
- Ragdoll joint snapshots from the dead player's owner, relayed to other clients.
- Owner/admin start, kick, ban, promote and demote actions.

## Admin

The room creator registers the game room and receives an owner token. The token is kept in that browser tab's session storage, not in Supabase presence. Press **Tab** on PC to toggle the scoreboard. It shows K/D and Live/Dead, and authorized admins get KICK/BAN buttons. The room owner can also PROMOTE/DEMOTE admins.

## Current anti-cheat boundary

This is an initial server-authority layer, not a cheat-proof competitive server. It performs movement bounds/speed checks and validates reported hits against server-held player positions, recent server-observed shot direction, weapon cadence, range, team rules and a simplified player capsule. However, the server does **not yet load the actual map JSON/BSP collision hull**, so it cannot prove that a wall, door or map prop blocks a shot. It also does not simulate every grenade bounce, bot decision or ragdoll constraint on the server. The client still renders/predicts movement locally. Use private/testing rooms until map collision, grenade trajectory, ammo/reload and full round simulation are moved server-side.

## Local development

```bash
cd server
npm install
npm start
```

The health endpoint is `http://localhost:8787/health`.
