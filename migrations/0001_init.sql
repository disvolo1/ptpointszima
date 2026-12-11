CREATE TABLE IF NOT EXISTS teams (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, score INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS users (
 id INTEGER PRIMARY KEY, username TEXT, first_name TEXT, team_id INTEGER
);
CREATE TABLE IF NOT EXISTS points_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT, team_id INTEGER NOT NULL, team_name TEXT NOT NULL,
 points INTEGER NOT NULL, new_score INTEGER NOT NULL, user_id INTEGER NOT NULL,
 username TEXT, first_name TEXT, activity TEXT, result TEXT,
 created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_points_history_id ON points_history(id DESC);
CREATE TABLE IF NOT EXISTS missions (
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, description TEXT NOT NULL,
 points INTEGER NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS issued_missions (
 id INTEGER PRIMARY KEY AUTOINCREMENT, mission_id INTEGER NOT NULL, team_id INTEGER NOT NULL,
 issued_to_user_id INTEGER, status TEXT NOT NULL DEFAULT 'active',
 issued_at TEXT NOT NULL DEFAULT (datetime('now')), completed_at TEXT,
 UNIQUE(mission_id,team_id)
);
CREATE TABLE IF NOT EXISTS scoreboard_config (
 id INTEGER PRIMARY KEY CHECK(id=1), chat_id INTEGER NOT NULL, message_id INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pending_actions (
 user_id INTEGER PRIMARY KEY, action TEXT NOT NULL, team_id INTEGER NOT NULL
);

INSERT INTO teams(name,score) VALUES
 ('Да, это жестко',0),
 ('эщкерешки',0),
 ('3 дистрикт',0),
 ('Райан Пингослинг',0),
 ('Пив Таблет',0),
 ('отдел подачи',0),
 ('7Я',0),
 ('Еще один пивной отряд',0),
 ('99 ПРОБЛЕМ',0),
 ('арбуз 10кг',0);
