-- What stands next to a name on a leaderboard, and how good a player is over all songs.
ALTER TABLE players ADD COLUMN picture TEXT NOT NULL DEFAULT 'note';
ALTER TABLE players ADD COLUMN accent TEXT NOT NULL DEFAULT '#ffb938';
ALTER TABLE players ADD COLUMN level INTEGER NOT NULL DEFAULT 1;
ALTER TABLE players ADD COLUMN rating INTEGER NOT NULL DEFAULT 0;
CREATE INDEX players_rating ON players (rating DESC) WHERE rating > 0;

-- Titles come from YouTube and never from players. NULL as long as nobody knows.
CREATE TABLE songs (
  id TEXT PRIMARY KEY,
  title TEXT,
  artist TEXT,
  asked_at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;

-- Every computer makes its own charts. Those of a song that are nearly the same share one row, the first that came in.
CREATE TABLE charts (
  id INTEGER PRIMARY KEY,
  song TEXT NOT NULL,
  difficulty INTEGER NOT NULL,
  hash TEXT NOT NULL,
  -- Newest version of the chart generator that made it.
  version INTEGER NOT NULL,
  stars REAL NOT NULL,
  note_count INTEGER NOT NULL,
  -- How many scores there are, kept up to date below.
  players INTEGER NOT NULL DEFAULT 0,
  -- Packed like in src/online/run.ts, as base64. Last, so that lists need not read it.
  notes TEXT NOT NULL,
  UNIQUE (song, difficulty, hash)
) STRICT;

-- The best run of a player on a song and difficulty.
CREATE TABLE scores (
  player TEXT NOT NULL,
  song TEXT NOT NULL,
  difficulty INTEGER NOT NULL,
  chart INTEGER NOT NULL,
  score INTEGER NOT NULL,
  accuracy REAL NOT NULL,
  combo INTEGER NOT NULL,
  misses INTEGER NOT NULL,
  -- One bit for each of MODS, and the speed of the song in percent.
  mods INTEGER NOT NULL,
  rate INTEGER NOT NULL,
  -- Worth for the rating.
  points INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (player, song, difficulty)
) STRICT, WITHOUT ROWID;
CREATE INDEX scores_board ON scores (chart, score DESC, at);

CREATE TRIGGER score_added AFTER INSERT ON scores BEGIN
  UPDATE charts SET players = players + 1 WHERE id = NEW.chart;
END;
CREATE TRIGGER score_moved AFTER UPDATE OF chart ON scores WHEN OLD.chart <> NEW.chart BEGIN
  UPDATE charts SET players = players + 1 WHERE id = NEW.chart;
  UPDATE charts SET players = players - 1 WHERE id = OLD.chart;
  DELETE FROM charts WHERE id = OLD.chart AND players <= 0;
END;
CREATE TRIGGER score_removed AFTER DELETE ON scores BEGIN
  UPDATE charts SET players = players - 1 WHERE id = OLD.chart;
  DELETE FROM charts WHERE id = OLD.chart AND players <= 0;
END;
