-- @no-transaction
--
-- The Gillott House: dinner can be set at the kitchen wall (the Groceries & Meals
-- screen), which is no signed-in person. SQLite cannot widen the via CHECK or
-- loosen set_by in place, so grocery_dinners is rebuilt while foreign-key
-- enforcement is paused, as 002_flatten.sql rebuilt the items. A wall line is
-- via 'wall' with no set_by; every phone or voice line still names its person.

PRAGMA foreign_keys = OFF;

BEGIN IMMEDIATE;

CREATE TABLE grocery_dinners_new (
  day    TEXT PRIMARY KEY
           CHECK (day GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  dish   TEXT NOT NULL
           CHECK (length(dish) BETWEEN 1 AND 60 AND dish = trim(dish)),
  via    TEXT NOT NULL CHECK (via IN ('phone', 'voice', 'wall')),
  set_by TEXT REFERENCES users(id),
  set_at TEXT NOT NULL,
  CHECK ((via = 'wall') = (set_by IS NULL))
);

INSERT INTO grocery_dinners_new (day, dish, via, set_by, set_at)
SELECT day, dish, via, set_by, set_at FROM grocery_dinners;

DROP TABLE grocery_dinners;
ALTER TABLE grocery_dinners_new RENAME TO grocery_dinners;

COMMIT;

PRAGMA foreign_keys = ON;
