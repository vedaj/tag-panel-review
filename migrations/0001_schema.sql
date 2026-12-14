-- D1 schema: the final state of the Supabase migrations, plus Better Auth's tables.

-- Better Auth
CREATE TABLE "user" (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT NOT NULL UNIQUE,
  emailVerified INTEGER NOT NULL DEFAULT 0,
  image         TEXT,
  createdAt     TEXT NOT NULL,
  updatedAt     TEXT NOT NULL,
  lastSignInAt  TEXT
);
CREATE TABLE "session" (
  id        TEXT PRIMARY KEY,
  userId    TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  token     TEXT NOT NULL UNIQUE,
  expiresAt TEXT NOT NULL,
  ipAddress TEXT,
  userAgent TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX session_user_idx ON "session"(userId);
CREATE TABLE "account" (
  id                    TEXT PRIMARY KEY,
  userId                TEXT NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  accountId             TEXT NOT NULL,
  providerId            TEXT NOT NULL,
  accessToken           TEXT,
  refreshToken          TEXT,
  accessTokenExpiresAt  TEXT,
  refreshTokenExpiresAt TEXT,
  scope                 TEXT,
  idToken               TEXT,
  password              TEXT,
  createdAt             TEXT NOT NULL,
  updatedAt             TEXT NOT NULL
);
CREATE INDEX account_user_idx ON "account"(userId);
CREATE TABLE "verification" (
  id         TEXT PRIMARY KEY,
  identifier TEXT NOT NULL,
  value      TEXT NOT NULL,
  expiresAt  TEXT NOT NULL,
  createdAt  TEXT,
  updatedAt  TEXT
);
CREATE INDEX verification_identifier_idx ON "verification"(identifier);
CREATE TABLE "rateLimit" (
  id          TEXT PRIMARY KEY,
  key         TEXT NOT NULL UNIQUE,
  count       INTEGER NOT NULL,
  lastRequest INTEGER NOT NULL
);

-- Application
CREATE TABLE tags (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE,
  short_name TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE profiles (
  id         TEXT PRIMARY KEY REFERENCES "user"(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  email      TEXT NOT NULL UNIQUE,
  tag_id     TEXT REFERENCES tags(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE reviews (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  order_index INTEGER NOT NULL DEFAULT 0,
  program     TEXT NOT NULL DEFAULT 'btech' CHECK (program IN ('btech','mtech')),
  created_by  TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX reviews_program_idx ON reviews(program);

CREATE TABLE groups (
  id                    TEXT PRIMARY KEY,
  name                  TEXT NOT NULL,
  project_title         TEXT NOT NULL DEFAULT '',
  guide1                TEXT NOT NULL DEFAULT '',
  guide2                TEXT,
  guide1_id             TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  guide2_id             TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  guide_approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (guide_approval_status IN ('pending','approved')),
  guide_approved_at     TEXT,
  guide_approved_by     TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  project_type          TEXT NOT NULL DEFAULT '' CHECK (project_type IN ('research','application','software','')),
  program               TEXT NOT NULL DEFAULT 'btech' CHECK (program IN ('btech','mtech')),
  tag_id                TEXT REFERENCES tags(id) ON DELETE SET NULL,
  created_at            TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (program, name)
);
CREATE INDEX groups_guide1_idx ON groups(guide1_id);
CREATE INDEX groups_guide2_idx ON groups(guide2_id);
CREATE INDEX groups_tag_idx    ON groups(tag_id);

CREATE TABLE students (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  roll_number TEXT NOT NULL UNIQUE,
  group_id    TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX students_group_idx ON students(group_id);

CREATE TABLE criteria (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL,
  description   TEXT DEFAULT '',
  max_marks     REAL NOT NULL DEFAULT 10,
  order_index   INTEGER NOT NULL DEFAULT 0,
  project_type  TEXT NOT NULL DEFAULT 'all' CHECK (project_type IN ('research','application','software','all')),
  allowed_marks TEXT NOT NULL DEFAULT '',
  review_type   TEXT NOT NULL DEFAULT 'panel' CHECK (review_type IN ('panel','guide')),
  review_id     TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  tag_id        TEXT REFERENCES tags(id) ON DELETE SET NULL,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX criteria_review_idx ON criteria(review_id);

CREATE TABLE sub_criteria (
  id            TEXT PRIMARY KEY,
  criteria_id   TEXT NOT NULL REFERENCES criteria(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  description   TEXT DEFAULT '',
  max_marks     REAL NOT NULL DEFAULT 5,
  order_index   INTEGER NOT NULL DEFAULT 0,
  allowed_marks TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX sub_criteria_criteria_idx ON sub_criteria(criteria_id);

CREATE TABLE panel_assignments (
  id         TEXT PRIMARY KEY,
  faculty_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  group_id   TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (faculty_id, group_id)
);

CREATE TABLE grades (
  id              TEXT PRIMARY KEY,
  faculty_id      TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  student_id      TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE,
  criteria_id     TEXT NOT NULL REFERENCES criteria(id) ON DELETE CASCADE,
  sub_criteria_id TEXT REFERENCES sub_criteria(id) ON DELETE CASCADE,
  review_id       TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  marks           REAL NOT NULL DEFAULT 0,
  created_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at      TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
-- ifnull: two NULLs must collide, or every save adds another row
CREATE UNIQUE INDEX grades_unique ON grades(review_id, faculty_id, student_id, criteria_id, ifnull(sub_criteria_id, ''));
CREATE INDEX grades_faculty_idx ON grades(faculty_id, review_id);
CREATE INDEX grades_student_idx ON grades(student_id);

CREATE TABLE feedback (
  id         TEXT PRIMARY KEY,
  faculty_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  group_id   TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  student_id TEXT REFERENCES students(id) ON DELETE CASCADE,
  review_id  TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  content    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE UNIQUE INDEX feedback_unique ON feedback(review_id, faculty_id, group_id, ifnull(student_id, ''));
CREATE INDEX feedback_group_idx ON feedback(group_id);

CREATE TABLE tag_reviews (
  id           TEXT PRIMARY KEY,
  tag_id       TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  review_id    TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'upcoming' CHECK (status IN ('upcoming','active','locked')),
  expires_at   TEXT,
  activated_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  activated_at TEXT,
  locked_by    TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  locked_at    TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE (tag_id, review_id)
);

CREATE TABLE review_unlock_requests (
  id           TEXT PRIMARY KEY,
  tag_id       TEXT NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  review_id    TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  reason       TEXT,
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by  TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  reviewed_at  TEXT,
  created_at   TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);

CREATE TABLE group_review_status (
  id                    TEXT PRIMARY KEY,
  group_id              TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  review_id             TEXT NOT NULL REFERENCES reviews(id) ON DELETE CASCADE,
  guide_approval_status TEXT NOT NULL DEFAULT 'pending' CHECK (guide_approval_status IN ('pending','approved')),
  guide_approved_at     TEXT,
  guide_approved_by     TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  UNIQUE (group_id, review_id)
);

CREATE TABLE user_roles (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  role       TEXT NOT NULL CHECK (role IN ('institution_admin','program_admin','tag_admin')),
  program    TEXT CHECK (program IN ('btech','mtech')),
  tag_id     TEXT REFERENCES tags(id) ON DELETE CASCADE,
  granted_by TEXT REFERENCES profiles(id) ON DELETE SET NULL,
  granted_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  CHECK (
       (role = 'institution_admin' AND program IS NULL     AND tag_id IS NULL)
    OR (role = 'program_admin'     AND program IS NOT NULL AND tag_id IS NULL)
    OR (role = 'tag_admin'         AND program IS NOT NULL AND tag_id IS NOT NULL)
  )
);
CREATE UNIQUE INDEX user_roles_unique ON user_roles(user_id, role, ifnull(program,''), ifnull(tag_id,''));
CREATE INDEX user_roles_program_tag_idx ON user_roles(program, tag_id);

-- Data rules that were Postgres triggers
CREATE TRIGGER students_mtech_single_insert BEFORE INSERT ON students
WHEN EXISTS (SELECT 1 FROM groups WHERE id = NEW.group_id AND program = 'mtech')
 AND EXISTS (SELECT 1 FROM students WHERE group_id = NEW.group_id AND id <> NEW.id AND roll_number <> NEW.roll_number)
BEGIN SELECT RAISE(ABORT, 'An M.Tech project can only have one student'); END;

CREATE TRIGGER students_mtech_single_update BEFORE UPDATE OF group_id ON students
WHEN EXISTS (SELECT 1 FROM groups WHERE id = NEW.group_id AND program = 'mtech')
 AND EXISTS (SELECT 1 FROM students WHERE group_id = NEW.group_id AND id <> NEW.id)
BEGIN SELECT RAISE(ABORT, 'An M.Tech project can only have one student'); END;

CREATE TRIGGER groups_mtech_single BEFORE UPDATE OF program ON groups
WHEN NEW.program = 'mtech' AND (SELECT count(*) FROM students WHERE group_id = NEW.id) > 1
BEGIN SELECT RAISE(ABORT, 'An M.Tech project can only have one student'); END;

CREATE TRIGGER user_roles_home_tag BEFORE INSERT ON user_roles
WHEN NEW.role = 'tag_admin' AND NOT EXISTS (SELECT 1 FROM profiles WHERE id = NEW.user_id AND tag_id = NEW.tag_id)
BEGIN SELECT RAISE(ABORT, 'A TAG admin must be a member of that TAG'); END;

-- Moving to another TAG ends TAG-admin roles in the old one
CREATE TRIGGER profiles_tag_change_roles AFTER UPDATE OF tag_id ON profiles
WHEN NEW.tag_id IS NOT OLD.tag_id
BEGIN DELETE FROM user_roles WHERE user_id = NEW.id AND role = 'tag_admin' AND tag_id IS NOT NEW.tag_id; END;
