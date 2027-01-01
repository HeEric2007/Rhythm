# Design system

Six systems were read for this project. Each one is good at a different thing, so each one
decides a different thing here. Where they disagree, the table says who wins and why.

## What came from where

| Decision | Value | Source | Where it lives |
| --- | --- | --- | --- |
| Spacing ramp | 2 4 8 12 16 24 32 40 48 64 96 | The steps shared by Fluent (4px base), Carbon (`spacing-01` to `12`) and Atlassian (`space.025` to `1000`) | `--s-*` in `tokens.css` |
| How to use it | 0–8 inside a control, 12–24 inside a group, 32+ between groups | Atlassian's small, medium and large ranges | every screen |
| Parents own gaps | `gap` on the container; children carry no margins | Carbon's Stack | `.stack`, `.row` |
| Breakpoints | 600, 840, 1200 | Material 3, compact to large | `tokens.css`, `screens.css` |
| How layouts change | reflow, reposition, show and hide; never just shrink | Material 3 adaptive strategies, Fluent's responsive techniques | home and song screens |
| Content width | 1168px in a 1440px window | Ant Design | `--content` |
| Fixed and flexible panes | One pane has a fixed width; the other takes all resizing | Ant Design's left-right adaptation | home and song screens |
| Touch targets | 44px minimum | Apple and Fluent | `--target` |
| Play zones on touch | A quarter of the screen width for each lane | Apple: use as large an input area as possible | `game/input.ts` |
| Press states | Visible around a finger, not only under it | Apple, game controls | lane beam, receptors, buttons |
| Text sizes | rem units, 13px floor, survives 200% zoom | Apple, accessibility | `--t-*` |
| Contrast | 4.5:1 for text | Apple (WCAG AA) | palette |
| Never colour alone | Judgements have words, early or late has a side, ranks have letters | Apple, accessibility | stage HUD |
| Moving things | 350–500ms spring curves | Material 3 springs, converted for the web | `--spatial*`, `--hero` |
| Fading things | 110–200ms, no overshoot | Carbon `fast-02`, Material 3 effects springs | `--effect*` |
| Screen changes | A quick fade, no slide | Fluent, top-level navigation | `app/nav.ts` |
| Where motion shows off | Only the results screen; menus stay quiet | Carbon, productive and expressive motion | results screen |
| Motion can be turned off | Follows the OS, with an override in settings | Apple, Fluent and Carbon | `data-motion` |

## The game's own language

The systems decide proportion and behaviour. The look comes from the game.

- **Controls are notes.** The main button is an amber note, with the same corner radius and the
  same lit top edge. Secondary buttons are receptors: outlined until pressed, then filled.
- **Blue outside, amber inside.** Lanes 1 and 4 are blue and lanes 2 and 3 are amber. Blue and
  yellow stay distinct in the common forms of colour blindness, and alternating them shows at a
  glance which hand a note belongs to.
- **The player's colours win.** Lanes, long bars, outlines, edges, floor and judgements can all be changed.
  The only limit is that a bright floor is dimmed, because combo and judgement are light text on it.
- **One typeface.** Archivo has a width axis: wide and heavy for titles, normal for reading.
- **The game is the hero image.** The home screen runs the real engine playing a real chart.
- **The start is the first song.** While the game is being built, notes land on four targets above the name,
  one on every beat. It is part of the page itself (`index.html`), so it is there with the first paint, and only moves what
  the compositor can move alone. Once the stage plays and nothing shifts any more, the last note lands, the
  name flies to its place in the header and the concert shows. It never waits for anything else.
- **The stage is a concert of the song itself.** The highway leans back in true perspective. The
  song's artwork fills the video wall it comes from, and spotlights and crowd move to the
  detected beats. Songs without artwork get a sunrise whose rays are their own loudness.
- **Other places follow the same rules.** Space, neon city and the plain stage are drawn in three steps like
  the concert: soft light on a small picture, sharp edges on top, moving things in one call. They take the
  player's colors, breathe with the beat, and stand still with reduced motion. A picture of the player's own
  is always darkened behind the notes.
- **Depth never costs timing.** Notes are circles that face the player and stay round at any distance,
  with a white rim against any background. The targets are rings of the same size: a hit is on time when
  the two are one, and a hold ends in a circle too. The camera is gentle, so notes grow about 2.4 times
  on their way instead of rushing at the end. The highway is nearly opaque, and combo and judgement lie
  under the notes. A flat view with constant speed is one switch away.
- **The camera may move, the beat may not.** At every angle, note size and lane width the receptors are the
  plane where the picture is true to scale, so a note takes the same time and lands on the same spot.
- **A hit may be loud, the next note may not suffer.** Effects stay around the targets and are over within a
  second. They come from a fixed pool, so a fast passage replaces the oldest instead of piling up.
  With reduced motion every one of them is the same short glow.
- **Other shapes keep that promise.** Every note skin is as wide as the circle, has its middle on the
  beat and meets a target of its own outline. Shapes are exact distance fields in the same draw call,
  so rims stay even and edges sharp at any size.

## What this does not take

- Ant Design's 24 columns and Fluent's 12: these screens have two panes, not a grid of cards.
- Material's colour and shape systems, and every system's component styling.
- Apple's 30–60 fps guidance is treated as a floor. The stage draws at the display's refresh rate.

## Pages read

Apple HIG: layout, designing for games, game controls, motion, typography, accessibility.
Material 3: layout overview, adaptive design, motion physics, easing and duration; the breakpoint
values come from Android's window size class page. Fluent 2: layout, motion. Carbon: spacing,
motion. Atlassian: spacing. Ant Design: layout, motion.
