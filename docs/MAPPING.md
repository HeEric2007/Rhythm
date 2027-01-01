# How charts are made

The generator follows what human mappers do. Its numbers come from a study of the best-rated ranked
4K osu!mania maps: 90 sets rated 8.6 to 9.5 out of 10, 452 difficulties, 364 of them with a constant
tempo and used for the rhythm counts. Only note positions were studied. No map or song is part of
this project; what remains here are averages.

## What good maps have in common

| | Easy | Normal | Hard | Expert |
|---|---|---|---|---|
| Notes per second (median) | 3.4 | 6.1 | 9.5 | 13.1 |
| Most common step | beat, then half beat | half beat | half and quarter beat | quarter beat |
| Beats that carry a chord | 13–28% | 35–53% | 63–75% | 77–87% |
| Half beats that carry a chord | 4–8% | 9–11% | 21–23% | 40–46% |
| Three-note chords on beat one | 0% | 1% | 13% | 35% |
| Held notes | 11% | 10% | 10% | 11% |
| Bars with the rhythm of two bars before | 46% | 32% | 32% | 32% |
| Bars with the same lanes as two bars before | 2% | 1% | 1% | 1% |

- **The pulse is always mapped.** Beats are used more than any other position at every level.
- **A rhythm lasts a phrase.** Mappers pick what to follow, keep to it for a few bars, then change with the song.
- **Easier maps are the harder ones with notes taken out.** 99% of their rows exist one level up.
- **Chords mean drums.** They sit on kick, snare and crash. Quiet sounds get one note.
- **Rhythm repeats, lanes do not.** The same riff returns with a new shape under the fingers.
- **Hands keep moving.** Of three quick notes about a third run in one direction, half turn, 15–20% trill,
  and only 1–3% stay on a lane.
- **Busy passages are about 1.6 times as dense as calm ones.**

The [ranking criteria](https://osu.ppy.sh/wiki/en/Ranking_criteria/osu%21mania) add the limits: how long a run may last before a pause, no quick
repeats on one lane for beginners, holds only on sounds that last.

## What the generator does

1. `grid.ts` puts every attack that was heard on its position in the bar. Played music keeps its own timing.
2. `structure.ts` measures how energetic each bar is, finds repeats and cuts the song into phrases.
3. `rhythm.ts` chooses whole columns (one position of the bar across a phrase) until the density for that level
   and energy is reached, then adds single strong hits such as fills. A faint sound needs the same place in
   the other bars to back it up. It goes from expert to easy, so each level is a subset.
4. `accents.ts` knows from the table how many chords a phrase should have and gives them to the strongest drums.
5. `holds.ts` holds notes whose sound keeps ringing, never with another note inside on easy and normal.
6. `lanes.ts` draws lanes from the counted moves in `moves.ts`. Melody direction, hand balance and
   limits on repeats and trills adjust the draw.
7. `stars.ts` rates the result on osu!'s scale (correlation 0.999 with 452 official ratings).

"Change the chart" (`tune.ts`) works on the finished charts. Fewer notes leaves out the weakest positions first, in
stretches of four bars. More notes come from the next harder chart of the same song, then from its beats, then from
doubling the strongest hits. Lanes stay as they were made unless that would break one of the rules above.

Charts are deliberately a little lighter than ranked maps of the same name, since those are made for people
who already play every day.
