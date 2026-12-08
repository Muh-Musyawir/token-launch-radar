# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Muh-Musyawir/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Muh-Musyawir/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A pre-token launch radar: every protocol in DefiLlama's snapshot that records no token and is not a wrapped or staked product is ranked by the fully diluted value its launch would imply, with a sector multiple learned from the snapshot's own live-token protocols, a size factor fitted on the same data, and a six-step farm plan with costs and times for each one.

## Run it

```sh
node main.ts --input <kit>/input/snapshot.json --output out
```

`main.ts` reads the sealed snapshot and writes `out/board.json`, `out/data.js`, `out/dashboard/`, `out/screenshots/` and `out/dossier.json`. `node validate.mjs out` runs a local copy of the gate's seven checks.

---

<sub>Entered on [make.fun](https://make.fun/?ref=wjdk8q51&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
