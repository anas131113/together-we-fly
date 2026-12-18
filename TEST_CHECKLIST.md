# ONE SHIP — Test checklist (before deploy)

Run the server on your laptop: `npm start`
Big screen: `http://localhost:3000/screen?key=dev` · Phones: scan the QR code (same Wi-Fi as the laptop).
Fake players (optional): `npm run bots -- 8` in a second terminal.

## A. Setup
- [ ] The big screen opens on the lobby with the 3D ship and a QR code.
- [ ] Clicking once on the big screen turns on the sound (the yellow hint goes away).
- [ ] **F** = full screen works. **M** = mute and unmute.
- [ ] A phone on the same Wi-Fi can scan the QR code and open the join page.

## B. Lobby and joining (phones)
- [ ] Type a nickname (max 16 characters) → "Rejoindre l'équipage" → your role appears.
- [ ] Your name flies onto its role card on the big screen; the counter goes up (X / 20).
- [ ] Two people with the same name get "Anas" and "Anas 2".
- [ ] With 1–4 phones, some phones get 2 or more buttons; all 5 roles are always covered.
- [ ] Hold your button in the lobby → the ship reacts (training).
- [ ] Close a phone's browser and reopen it within 60 s → same nickname, no new join.
- [ ] 21st player → "Partie complète" (test with `npm run bots -- 20` + your phone).

## C. Round 1 « Le Chaos »
- [ ] **Space** → title card "Interdit de parler !" → roles are dealt again (phones show "Nouveau poste").
- [ ] **Space** → 3-2-1-GO (beeps) → phones show "Prêts ?" then "GO !".
- [ ] Left / right thrusters turn the ship, the engine pushes it forward, the shield appears at 50 %.
- [ ] Laser fires when enough laser players hold (X / Y prêts), then recharges for 2.5 s.
- [ ] Stars: +10, asteroid shot: +5, hit: −15 (phones buzz and flash red), 5 hits = crash.
- [ ] After 90 s (or a crash): banner → results with count-up and 3 debrief questions.

- [ ] Steering: **Gauche** turns the ship LEFT, **Droite** turns it RIGHT (flame appears on the opposite side, in the pressing group's colour).

## D. Round 2 « Le Plan »
- [ ] **Space** → title → **Space** → 60 s planning screen ("Organisez-vous !"). Space skips it.
- [ ] Countdown → round → results.

## E. Round 3 « Le Sabotage » (needs 8+ players for a saboteur)
- [ ] Title says "⚠️ Des saboteurs ont infiltré l'équipage…".
- [ ] On each phone: hold the role name (top left) 2 s → secret panel: SABOTEUR or LOYAL.
- [ ] The panel closes with "Masquer" or by itself after 9 s.
- [ ] Saboteur holding their button makes their group weaker.
- [ ] Big screen shows "⚠️ Interférence détectée — <rôle>" (no name, max once per 4 s per group).
- [ ] Saboteur's GLITCH button (only in flight, once): left/right reversed 3 s, screen glitches, all phones buzz.
- [ ] 0 saboteurs with fewer than 8 players, 1 with 8–14, 2 with 15–20.

## F. Vote
- [ ] After round 3 results: **Space** (or **V**) → "Vote d'éjection" with a 30 s timer.
- [ ] Phones show every crewmate (not yourself) + "Personne · passer"; you can change your vote.
- [ ] Big screen shows "X / Y ont voté" and lights up names; never who voted for whom.
- [ ] Vote ends when everyone voted, after 30 s, or with **Space** on the big screen.
- [ ] Reveal: vote count → ejected name (or "Personne n'est éjecté" on a tie) → SABOTEUR / LOYAL → real saboteurs.
- [ ] The ejected phone shows "Tu as été éjecté".
- [ ] With 0 saboteurs: "Il n'y avait aucun saboteur !".

## G. Final
- [ ] **Space** → final chart of the 3 rounds (negative scores go below the line), vote result line, final questions, soft skills.
- [ ] **R** twice → back to the lobby; everyone is back in (ejected player too).

## H. Robustness
- [ ] Wi-Fi drop on a phone → "Reconnexion…" bar, then it comes back on its own.
- [ ] Phone screen locks or app switch → buttons are released (ship does not stay stuck).
- [ ] Opening `/screen` without `?key=dev` → warning, no host controls.
- [ ] Projector: text is readable from the back of the room; the QR code is easy to scan.

## I. Team avatars (Anas · Dhia · Nesrine)
- [ ] Lobby: Anas big in the centre, Dhia and Nesrine on each side; Anas says a welcome line after ~1 s, then again every ~40 s.
- [ ] A new phone joins → Nesrine (sometimes Anas) greets them by nickname (max one greeting every 4 s).
- [ ] Each round title: Anas reads the round intro. Round 2 planning: Anas left, Nesrine right, tips every ~13 s.
- [ ] Countdown: Anas « 3… 2… 1… Décollage ! » in the bottom-left corner (small bust).
- [ ] In flight: the corner bust + bubble never covers the ship, the score, the timer or the hull.
- [ ] In flight: hits / stars / asteroids destroyed / idle group (names the group, e.g. « Propulseur droit ») trigger short reactions — never two at the same time, at most one every ~4 s.
- [ ] Hull at 1 → Dhia (or Anas) warns. Glitch / interference → a reaction.
- [ ] Round end: Anas says win or crash. Results: Anas on the right; compares with the last round; reads the debrief questions one by one (the one being read lights up).
- [ ] Vote: Anas on the left says « votez ». Reveal: Anas comments at the exact moment the role appears (saboteur / innocent / nobody).
- [ ] Final: Anas reads the final questions. **Space** → credits screen: all 3 avatars, « Un jeu créé par Anas · Dhia · Nesrine »; each one says a thank-you.
- [ ] The music gets quieter while an avatar speaks.
- [ ] Anas speaks the most (about 60–75 % of the lines).
- [ ] Phone: ~2 s after joining, Anas' bubble « Bienvenue {pseudo} ! Tu es … ». Round end: Anas win / crash bubble.
- [ ] Phone: ejected screen shows Anas. Secret panel (hold role 2 s): saboteur → red glitchy « villain » Anas; loyal → normal Anas.
- [ ] Texts: edit a line in `public/avatars/avatars.json`, reload the screen → the new text is used (no code change).
- [ ] Voice (optional): put an mp3 in `public/avatars/anas/voice/` and set `"voice"` on a line → it plays and the wave bar follows it.
- [ ] Final chart: only one line under the bars (the zero line).

## J. Design (projector)
- [ ] Labels readable from the back of the room; no tiny spaced-out capitals.
- [ ] Big titles/numbers in Oxanium, everything else in Barlow; solid dark panels, no heavy glow.
- [ ] No emojis in the UI (outline SVG icons only). Crew patch « Anas · Dhia · Nesrine » in the lobby and credits.

When everything is checked, say exactly: **"everything checked, go deploy"**.
