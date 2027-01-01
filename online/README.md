# The online server

Players, leaderboards, profiles and parties. One Cloudflare Worker (`src/`) with a D1 database (`migrations/`) and a Durable
Object for each party. Everything fits the free plan, which needs no payment card: when a daily limit is reached, online play
takes a break until the next day (00:00 UTC), and the rest of the game goes on as usual.

The game only knows this server when its address is in `ONLINE_URL` in `src/app/links.ts`. Without one, everything online is hidden.

## On this computer

```sh
npm run online        # http://127.0.0.1:8787, with a database in online/.wrangler
VITE_ONLINE_URL=http://127.0.0.1:8787 npm run dev
npm run test:online   # starts a server of its own with an empty database
```

## Put it online

```sh
npx wrangler login
npm run online:deploy
```

Run it again after every change; it also brings the database up to date. Then `npm run test:party -- --live` plays a party on the real
server and deletes its test players.

For a server on another account, take `database_id` out of `wrangler.jsonc` first. The first deploy creates a database, `npx wrangler d1 list`
shows its id, and the printed address belongs in `ONLINE_URL`.

## Look after it

Players can report a profile. After reports about pictures or words from three players, the player's own pictures and text are
hidden until you have looked. The name stays, so rename the player if that is the problem.

```sh
npm run online:admin -- list               # open reports, and who is hidden
npm run online:admin -- show <id>          # profile, reports, scores; saves the pictures so you can look at them
npm run online:admin -- clear <id>         # nothing is wrong, show it again
npm run online:admin -- hide <id>          # keep pictures and text hidden
npm run online:admin -- rename <id> New name
npm run online:admin -- remove-scores <id> # for scores that can't be real
npm run online:admin -- delete <id>        # the player and everything of theirs
```

A hidden player stays hidden, whatever they change, until you `clear` them. Once they change their profile, they can be reported
again even if you had settled it. Add `--local` to try any of this on your own computer.

## What it keeps

- A player: name, about text, color, level, a picture and a banner (names of drawn ones, or WebP files of at most 40 and 120 KB),
  the best run per song and difficulty, and a hash of their secret. No email, no address, no song names from players' own files.
- Songs: YouTube's id, and the title and channel as YouTube gives them.
- Reports: who, about whom, why and when.

"Go offline and delete my online profile" deletes all rows of a player at once. Somebody who loses their account code and their
computer can't be told apart from anyone else, so nobody can give the player back to them.

## What a played song costs

About three requests (the leaderboard before and after, and the run), up to 170 rows read and at most 14 written. A new best run
takes the server 1 to 4 ms to play again, of the 10 ms it may use. The free plan has 100,000 requests, 5 million rows read and
100,000 rows written a day.

## What a party costs

Somebody who plays sends two small messages a second, and Cloudflare counts twenty of them as one request: 360 requests per player
and hour. Four friends who play for two hours without a break use about 3,000 of the 100,000 requests of a day, and with at most
eight players in a party no single one can use them up. What the server sends is free, and a party sleeps while nobody does
anything. The tighter limit is the time in which parties are awake, which is while somebody plays: about 29 hours a day, for all
parties together. A party keeps names, scores and the address of the YouTube song until the last player has left, and nothing after that.
