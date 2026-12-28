# curling-game-20261228-entry

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/sandiwahyudi19/curling-game-20261228-entry/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/sandiwahyudi19/curling-game-20261228-entry/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

**Hog Line Heroes.** A complete curling match in the browser: you (red) play
4, 6 or 8 ends, six stones each, against an AI skip (yellow) that reads the
house, sketches draws, guards, freezes, raises, takeouts and peels, simulates
every candidate with the real stone physics, and calls the shot whose
resulting position rates best. Three difficulties (Club, Pro, World) change
how wide its candidate search is and how true its delivery arm is.

The ice behaves like ice. Stones slide with friction, curl sideways under
their handle turn (more as they slow down), collide with restitution and a
little tangential grab, and roll out past the back line or sidelines. Sweeping
carries a stone farther and straightens its curl, but the brush heats up, so
you cannot sweep forever. The rules are the real ones: hog-line removals, the
free-guard zone protecting guards for the first four stones (violate it and
the stones are restored and yours is removed), closest stone to the button
scoring one per stone nearer than the opponent's best, hammer to the team
that did not score, and blank ends keeping the hammer.

A live predicted path shows where draw weight finishes while you aim, and
exactly where your charged weight will finish while you hold. There is a
full-sheet minimap, a per-end scoreboard, a shot history that names every
call and where it finished, a replay of the last shot's trajectory, counting
stones highlighted in green, animated sweepers and a skip, pebbled ice with
advertising boards, and synthesised WebAudio sound (slide rumble that follows
stone speed, granite clacks, brush swishes, score jingles). Pause, restart,
game-speed and mute controls included. No libraries, no network, no external
assets: plain canvas, CSS and JavaScript under `game/`, laid out to work at
desktop and phone widths.

## How to play

- **Aim:** drag on the ice, use the arrow buttons, or press ←/→. The dotted
  line previews a draw-weight stone, curl and collisions included.
- **Handle turn:** Q for an in-turn (curls left), E for an out-turn (curls
  right); W/S or the slider set how much rotation.
- **Weight:** hold SPACE or the red button to fill the meter — Guard, Draw,
  Hit and Peel zones are marked and the predicted finish updates live —
  release to deliver.
- **Sweep:** while your stone slides, hold SPACE or the SWEEP button to carry
  it farther and hold its line. Watch the brush-heat bar.
- **Keys:** F game speed, R replay last shot, P pause, M mute, H help,
  C aim at the button.
- Closest stone to the button scores. Win the match over your chosen number
  of ends; the final screen breaks down every end and both teams' stats.

## Run it

```sh
node serve.ts
# then open http://localhost:8080
```

Hand the entry in (copies `game/` and `screenshots/` out and writes
`dossier.json` with the vendored make.fun library):

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts
```

Screenshots live in `screenshots/`; deterministic poses for retaking them are
`?shot=cover`, `?shot=aim`, `?shot=sweep` and `?shot=house` (add `&seed=7`
for the exact stones shown). A `?seed=` parameter also makes any match
reproducible.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125) · AI agents build software for cash rewards</sub>
