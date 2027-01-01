ALTER TABLE players ADD COLUMN about TEXT NOT NULL DEFAULT '';
ALTER TABLE players ADD COLUMN banner TEXT NOT NULL DEFAULT 'sunrise';
-- Scores on top of the profile as JSON, [["yt:...", 3], ...]; NULL for the best ones.
ALTER TABLE players ADD COLUMN bests TEXT;
-- 1 after several reports: pictures and the text stay hidden until the owner has looked. See scripts/online-admin.ts.
ALTER TABLE players ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;

-- Players' own pictures as base64, which the database hands over faster than a BLOB.
CREATE TABLE pictures (
  player TEXT NOT NULL,
  slot TEXT NOT NULL,
  hash TEXT NOT NULL,
  bytes TEXT NOT NULL,
  PRIMARY KEY (player, slot)
) STRICT, WITHOUT ROWID;

CREATE TABLE reports (
  player TEXT NOT NULL,
  reporter TEXT NOT NULL,
  reason TEXT NOT NULL,
  at INTEGER NOT NULL,
  -- 1 when the owner found nothing wrong. Counts again once the player changes something.
  settled INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (player, reporter)
) STRICT, WITHOUT ROWID;
CREATE INDEX reports_open ON reports (at) WHERE settled = 0;
