require("dotenv").config();
const express = require("express");
const session = require("express-session");
const SQLiteStore = require("connect-sqlite3")(session);
const Database = require("better-sqlite3");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const crypto = require("crypto");
const path = require("path");

const required = ["DISCORD_CLIENT_ID", "DISCORD_CLIENT_SECRET", "DISCORD_REDIRECT_URI", "MASTER_DISCORD_ID", "SESSION_SECRET"];
for (const key of required) {
  if (!process.env[key] || process.env[key].startsWith("여기에") || process.env[key].startsWith("이곳을")) {
    console.error(`환경설정 ${key} 값을 .env 파일에 입력하세요.`);
    process.exit(1);
  }
}
if (process.env.SESSION_SECRET.length < 32) {
  console.error("SESSION_SECRET은 32자 이상의 무작위 문자열이어야 합니다.");
  process.exit(1);
}

const app = express();
const db = new Database("gvlx.sqlite");
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS admins (
  discord_id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  granted_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_keys (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_hash TEXT NOT NULL UNIQUE,
  label TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_by TEXT,
  used_at TEXT,
  revoked_at TEXT
);
`);
const MASTER_ID = process.env.MASTER_DISCORD_ID;
db.prepare("INSERT OR IGNORE INTO admins (discord_id, username, granted_at) VALUES (?, ?, ?)")
  .run(MASTER_ID, "최고 관리자", new Date().toISOString());

app.set("trust proxy", 1);
app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use(session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: "." }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 1000 * 60 * 60 * 24 * 7
  }
}));
app.use(express.static(path.join(__dirname, "public")));

const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const keyLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false });

function currentUser(req) { return req.session.user || null; }
function isLoggedIn(req, res, next) {
  if (!currentUser(req)) return res.status(401).json({ error: "먼저 디스코드로 로그인하세요." });
  next();
}
function isAdmin(req, res, next) {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: "로그인이 필요합니다." });
  const admin = db.prepare("SELECT discord_id FROM admins WHERE discord_id = ?").get(user.id);
  if (!admin) return res.status(403).json({ error: "관리자 권한이 없습니다." });
  next();
}
function isMaster(req, res, next) {
  if (!currentUser(req) || currentUser(req).id !== MASTER_ID) return res.status(403).json({ error: "최고 관리자만 사용할 수 있습니다." });
  next();
}
function safeUser(user) {
  return { id: user.id, username: user.username, avatar: user.avatar };
}

app.get("/api/me", (req, res) => {
  const user = currentUser(req);
  if (!user) return res.json({ loggedIn: false });
  const admin = db.prepare("SELECT discord_id FROM admins WHERE discord_id = ?").get(user.id);
  res.json({ loggedIn: true, user: safeUser(user), isAdmin: !!admin, isMaster: user.id === MASTER_ID });
});

app.get("/auth/discord", loginLimiter, (req, res) => {
  const state = crypto.randomBytes(24).toString("hex");
  req.session.oauthState = state;
  const params = new URLSearchParams({
    client_id: process.env.DISCORD_CLIENT_ID,
    redirect_uri: process.env.DISCORD_REDIRECT_URI,
    response_type: "code",
    scope: "identify",
    state
  });
  res.redirect("https://discord.com/oauth2/authorize?" + params.toString());
});

app.get("/auth/discord/callback", loginLimiter, async (req, res) => {
  try {
    if (!req.query.code || !req.query.state || req.query.state !== req.session.oauthState) {
      return res.status(400).send("로그인 인증이 만료되었거나 올바르지 않습니다. 다시 로그인하세요.");
    }
    delete req.session.oauthState;
    const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        client_secret: process.env.DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code: req.query.code,
        redirect_uri: process.env.DISCORD_REDIRECT_URI
      })
    });
    const token = await tokenResponse.json();
    if (!tokenResponse.ok || !token.access_token) return res.status(401).send("디스코드 인증에 실패했습니다.");
    const userResponse = await fetch("https://discord.com/api/users/@me", {
      headers: { Authorization: `Bearer ${token.access_token}` }
    });
    const user = await userResponse.json();
    if (!userResponse.ok || !user.id) return res.status(401).send("디스코드 사용자 정보를 가져오지 못했습니다.");
    req.session.regenerate(err => {
      if (err) return res.status(500).send("세션 생성 오류");
      req.session.user = { id: user.id, username: user.global_name || user.username, avatar: user.avatar };
      req.session.save(() => res.redirect("/"));
    });
  } catch (e) {
    console.error(e);
    res.status(500).send("로그인 처리 중 오류가 발생했습니다.");
  }
});

app.post("/auth/logout", isLoggedIn, (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.post("/api/admin/redeem-key", keyLimiter, isLoggedIn, (req, res) => {
  const raw = String(req.body.key || "").trim();
  if (!/^[A-Z0-9-]{12,80}$/.test(raw)) return res.status(400).json({ error: "키 형식이 올바르지 않습니다." });
  const hash = crypto.createHash("sha256").update(raw).digest("hex");
  const row = db.prepare("SELECT * FROM admin_keys WHERE key_hash = ?").get(hash);
  if (!row || row.revoked_at || row.used_by) return res.status(400).json({ error: "사용할 수 없는 키입니다." });
  const tx = db.transaction(() => {
    const result = db.prepare("UPDATE admin_keys SET used_by = ?, used_at = ? WHERE id = ? AND used_by IS NULL AND revoked_at IS NULL")
      .run(currentUser(req).id, new Date().toISOString(), row.id);
    if (result.changes !== 1) throw new Error("KEY_ALREADY_USED");
    db.prepare("INSERT OR REPLACE INTO admins (discord_id, username, granted_at) VALUES (?, ?, ?)")
      .run(currentUser(req).id, currentUser(req).username, new Date().toISOString());
  });
  try { tx(); res.json({ ok: true, message: "관리자 권한이 부여되었습니다. 다시 확인해 주세요." }); }
  catch { res.status(409).json({ error: "이미 사용된 키입니다." }); }
});

app.get("/api/admin/keys", isAdmin, isMaster, (req, res) => {
  const rows = db.prepare("SELECT id, label, created_at, used_by, used_at, revoked_at FROM admin_keys ORDER BY id DESC").all();
  res.json(rows);
});

app.post("/api/admin/keys", isAdmin, isMaster, (req, res) => {
  const label = String(req.body.label || "").trim().slice(0, 60) || "관리자";
  const raw = "GVLX-" + crypto.randomBytes(18).toString("hex").toUpperCase();
  const hash = crypto.createHash("sha256").update(raw).digest("hex");
  db.prepare("INSERT INTO admin_keys (key_hash, label, created_at) VALUES (?, ?, ?)")
    .run(hash, label, new Date().toISOString());
  // 원문 키는 생성 시 한 번만 반환하며 DB에는 해시만 저장합니다.
  res.json({ ok: true, key: raw, label });
});

app.delete("/api/admin/keys/:id", isAdmin, isMaster, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare("SELECT id, used_by FROM admin_keys WHERE id = ?").get(id);
  if (!row) return res.status(404).json({ error: "키를 찾을 수 없습니다." });
  db.prepare("UPDATE admin_keys SET revoked_at = ? WHERE id = ?").run(new Date().toISOString(), id);
  if (row.used_by) db.prepare("DELETE FROM admins WHERE discord_id = ? AND discord_id <> ?").run(row.used_by, MASTER_ID);
  res.json({ ok: true, message: "키가 폐기되었고 해당 키로 부여된 관리자 권한도 회수되었습니다." });
});

app.get("/api/admin/summary", isAdmin, (req, res) => {
  res.json({
    isMaster: currentUser(req).id === MASTER_ID,
    admins: db.prepare("SELECT discord_id, username, granted_at FROM admins ORDER BY granted_at").all(),
    keys: currentUser(req).id === MASTER_ID
      ? db.prepare("SELECT id, label, created_at, used_by, used_at, revoked_at FROM admin_keys ORDER BY id DESC").all()
      : []
  });
});

app.delete("/api/admin/users/:discordId", isAdmin, isMaster, (req, res) => {
  if (req.params.discordId === MASTER_ID) return res.status(400).json({ error: "최고 관리자 권한은 이 화면에서 회수할 수 없습니다." });
  db.prepare("DELETE FROM admins WHERE discord_id = ?").run(req.params.discordId);
  res.json({ ok: true });
});

const port = Number(process.env.PORT || 3000);
app.listen(port, () => console.log(`GVLX auth server: http://localhost:${port}`));
