# ONE SHIP — Together we fly

A real-time party game for a soft-skills presentation. One big screen shows a 3D spaceship;
3 to 20 players scan a QR code and each phone becomes one part of the ship
(left thruster, right thruster, engine, shield, laser). French or English.

Made by **Anas · Dhia · Nesrine**.

## Run locally

```bash
npm install
npm start            # http://localhost:3000
```

- Big screen (host): `http://localhost:3000/screen?key=dev`
- Phones (same Wi-Fi): the address printed in the terminal, or scan the QR code on the screen.
- Bot test: `npm run bots -- 8` (add `--url https://…` to target another server).
- Short test rounds: `npm run start:fast` (15 s rounds, 10 s vote).

## Environment variables

| Name | Default | What it does |
|---|---|---|
| `PORT` | `3000` | HTTP port (set by Render). |
| `HOST_KEY` | `dev` | Secret in the screen URL `?key=…`. Without it, the screen shows no host controls. |
| `PUBLIC_URL` | (empty) | Public https address used for the QR code. Empty = LAN IP (local only). |
| `FAST` | (empty) | `1` = short test mode. Never use it live. |

## Deploy (Render)

`render.yaml` is a Blueprint: free Node web service `together-we-fly`.
Create it from <https://dashboard.render.com/blueprints>. Render generates `HOST_KEY`: read it in the service Environment tab.
The free plan sleeps after 15 min without traffic: open the screen 5 min before presenting.

## Presenter guide

1. Open `/screen?key=<HOST_KEY>` on the laptop, press **F** (fullscreen), click once (sound), pick the language.
2. Players scan the QR code and type a nickname. Roles are shared out automatically.
3. **Space** moves to the next step: round 1 (no talking) → round 2 (60 s planning, talking allowed)
   → round 3 (saboteurs if 8+ players) → **vote** → final report → credits.
4. After each round, Anas reads the debrief questions: let the room answer.

| Key | Action |
|---|---|
| Space | Next step |
| V | Start / close the vote (after round 3) |
| L | Switch FR / EN (screen and every phone) |
| M | Sound on / off |
| F | Fullscreen |
| R (twice) | Reset to the lobby |

Avatar texts (FR + EN) live in `public/avatars/avatars.json`; every other text is in `public/js/i18n.js`.
