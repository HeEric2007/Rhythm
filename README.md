# Rhythm

Paste a YouTube link and play the song. Rhythm finds the beats and writes a four-lane chart in four
difficulties, then puts you on a 3D stage with the song's artwork on the video wall.

## Run it

You need Node 22.18 or newer. ffmpeg is optional, for the few videos without AAC audio.

```sh
npm install
npm run setup   # downloads yt-dlp into bin/ and checks its checksum
npm run dev     # http://localhost:5173
```

For production: `npm run build && npm start`, which serves on port 4173.

## Play

| Key | Does |
| --- | --- |
| D F J K | The four lanes (change them in settings) |
| Esc | Pause and resume |
| \` | Restart at once |

On a touch screen, tap the lanes. Hold the long notes until they end.

A play is worth up to 1,000,000 points: 850,000 for accuracy and 150,000 for combo. The gauge at the
top right shows the rank your score has reached so far.

| Rank | C | B | A | S | SS |
| --- | --- | --- | --- | --- | --- |
| Score | 550,000 | 700,000 | 800,000 | 900,000 | 980,000 |

| Hit | Perfect | Great | Good | OK |
| --- | --- | --- | --- | --- |
| Within | 38 ms | 68 ms | 105 ms | 140 ms |

Settings, then Colors, has six themes and changes the color of each lane, the long bars, the stage and the hit words.

**If hits feel off**, especially with Bluetooth headphones, open Settings, then "Measure it for me",
and tap along to 20 clicks.

## How it works

1. `server/` fetches a video's audio with yt-dlp and caches it. Audio files never leave the browser.
2. `src/analysis/` runs in a worker. It finds onsets, tempo and beats, then writes the charts.
3. `src/audio/clock.ts` turns the audio clock, which moves in steps, into an even song time.
4. `src/game/` judges key presses by their own timestamps, not by frame, so accuracy does not depend
   on the frame rate. The highway, notes and score are one WebGL draw call.
5. `src/screens/` and `src/ui/` are the menus. [docs/DESIGN.md](docs/DESIGN.md) explains the design,
   [docs/MAPPING.md](docs/MAPPING.md) how charts are made and which maps they learned from.

## Check it

```sh
npm test                             # unit tests
npm run build && npm run test:e2e    # plays the game in Chrome
npm run demo-chart                   # after changing the demo song or the chart generator
```

## Put it online

The Dockerfile builds one image with everything in it:

```sh
docker build -t rhythm . && docker run -p 4173:4173 -v rhythm:/data rhythm
```

Serve it over HTTPS: browsers only give precise timers to secure pages.

Before you open it to the public:

- **YouTube's terms** do not allow downloading videos without permission. Running it for yourself is
  one thing; a public site that does it for others is a risk you take on.
- **YouTube blocks many data centres.** Links that work at home may fail on a cloud server. Audio files
  always work.

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT`, `HOST` | 4173, all | Where to listen |
| `MAX_DURATION_S` | 600 | Longest video |
| `MAX_DOWNLOADS` | 2 | Downloads at the same time |
| `RATE_LIMIT` | 20 | New downloads per address in 10 minutes |
| `CACHE_DIR`, `CACHE_MAX_MB` | `.cache/tracks`, 2048 | Saved audio |
| `TRUST_PROXY` | off | Number of proxies in front |
| `YTDLP_PATH` | `bin/`, then `PATH` | Another yt-dlp |
