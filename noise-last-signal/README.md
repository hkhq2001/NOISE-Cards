# NOISE: آخر إشارة — The Last Signal

Independent real-time multiplayer strategy game under the NOISE identity.

## Confirmed rules
- Configurable tournament size: **2 to 100 teams**.
- Every player joins from their own phone.
- All teams act simultaneously in synchronized rounds.
- Each round lasts **60 seconds**.
- Players vote for the team's action; the captain confirms it.
- If the captain does not confirm before timeout, the most-voted action is used automatically.
- Actions: explore, intercept, shield, alliance, activate the major signal.
- Dark burgundy / black / antique-gold visual identity.
- Separate player, map/display, and admin views.

## Run locally
1. Install Node.js 18 or later.
2. Run \`npm install\`.
3. Set \`ADMIN_KEY\` to a long private secret.
4. Run \`npm start\`.
5. Open the local URL. Admin: \`/?view=admin\`, public map: \`/?view=map\`.

## Deploy
Deploy this directory as a Node web service (Render or another Node host):
- Root directory: \`noise-last-signal\`
- Build command: \`npm install\`
- Start command: \`npm start\`
- Environment variable: \`ADMIN_KEY\` (set a strong private value)

The server currently keeps live tournament state in memory. This first playable foundation is intended for prototype/testing; add persistent storage and stronger production hardening before a high-stakes public tournament.

## Views
- Player entry and private team screen: \`/\`
- Public map and scoreboard: \`/?view=map\`
- Admin console: \`/?view=admin\`

Do not share the admin key with players.