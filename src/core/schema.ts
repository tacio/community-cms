export const coreMigrations = [
  {
    id: "core-001",
    sql: [
      `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID`,
      `CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        email TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL,
        status TEXT NOT NULL,
        salt TEXT,
        password_hash TEXT,
        email_notifications INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      ) WITHOUT ROWID`,
      `CREATE INDEX sessions_user ON sessions(user_id)`,
      `CREATE TABLE tokens (
        token_hash TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        data TEXT NOT NULL DEFAULT '{}',
        created_by INTEGER REFERENCES users(id),
        expires_at INTEGER NOT NULL
      ) WITHOUT ROWID`,
      `CREATE TABLE roles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        system INTEGER NOT NULL DEFAULT 0
      ) WITHOUT ROWID`,
      `CREATE TABLE role_permissions (
        role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        permission TEXT NOT NULL,
        PRIMARY KEY (role_id, permission)
      ) WITHOUT ROWID`,
      `CREATE TABLE user_roles (
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role_id TEXT NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
        PRIMARY KEY (user_id, role_id)
      ) WITHOUT ROWID`,
      `CREATE INDEX user_roles_role ON user_roles(role_id)`,
      // Remembers which permissions were seen, so default grants happen only once.
      `CREATE TABLE known_permissions (key TEXT PRIMARY KEY) WITHOUT ROWID`,
      `CREATE TABLE notifications (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        vars TEXT NOT NULL DEFAULT '{}',
        url TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        read_at INTEGER
      )`,
      `CREATE INDEX notifications_user ON notifications(user_id, read_at)`,
      `CREATE TABLE audit_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE rate_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL) WITHOUT ROWID`,
      `CREATE TABLE files (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL,
        storage TEXT NOT NULL,
        members_only INTEGER NOT NULL DEFAULT 0,
        user_id INTEGER,
        created_at INTEGER NOT NULL
      )`,
      `CREATE TABLE file_chunks (
        file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
        idx INTEGER NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY (file_id, idx)
      )`,
      `INSERT INTO roles (id, name, description, system) VALUES
        ('admin', 'Administrator', 'Can do everything', 1),
        ('guest', 'Visitor', 'Anyone who is not logged in', 1),
        ('member', 'Member', 'Every active account', 1),
        ('moderator', 'Moderator', 'Keeps discussions healthy and approves new members', 0),
        ('editor', 'Editor', 'Publishes pages, news, events and polls', 0)`,
      `INSERT INTO role_permissions VALUES ('admin', '*')`,
    ],
  },
];
