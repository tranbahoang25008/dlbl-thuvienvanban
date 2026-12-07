// Vercel Serverless API (/api/state) — Multi-Device Registration, Admin Approval & Shared Encrypted Sync
// Stores state safely inside your Private GitHub repo (`cloud_state/users.json` & `cloud_state/shared_updates.json`).
// Zero external npm packages required — uses built-in Node.js `fs`, `path`, `crypto`, and `fetch`.

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_REPO = "tranbahoang25008/dlbl-thuvienvanban";
const DEFAULT_BRANCH = "main";
const USERS_FILE = "cloud_state/users.json";
const SHARED_FILE = "cloud_state/shared_updates.json";

let cachedHeader = null;
let cachedHeaderAt = 0;

function sha256Hex(str) {
  return crypto.createHash("sha256").update(String(str || ""), "utf8").digest("hex");
}

function getGhConfig() {
  const token = (process.env.GITHUB_TOKEN || "").trim();
  const repo = (process.env.GITHUB_REPO || DEFAULT_REPO).trim();
  const branch = (process.env.GITHUB_BRANCH || DEFAULT_BRANCH).trim();
  return { token, repo, branch };
}

function ghHeaders(token, raw = false) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
    "Content-Type": "application/json",
    "User-Agent": "dlbl-thuvienvanban-vercel-api",
  };
}

function parseDataEncHeader(buf) {
  if (!buf || buf.length < 16) throw new Error("data.enc quá ngắn.");
  const magic = buf.subarray(0, 4).toString("ascii");
  if (magic !== "PCN2") throw new Error("data.enc không đúng chuẩn PCN2.");
  const hLen = buf.readUInt32BE(4);
  return JSON.parse(buf.subarray(8, 8 + hLen).toString("utf8"));
}

async function getDataEncHeader() {
  if (cachedHeader && Date.now() - cachedHeaderAt < 60_000) return cachedHeader;
  // 1. Try local bundled data.enc
  const candidates = [
    path.join(process.cwd(), "data.enc"),
    path.join(__dirname, "..", "data.enc"),
  ];
  for (const fp of candidates) {
    try {
      if (fs.existsSync(fp)) {
        const hdr = parseDataEncHeader(fs.readFileSync(fp));
        cachedHeader = hdr;
        cachedHeaderAt = Date.now();
        return hdr;
      }
    } catch {}
  }
  // 2. Fallback: read from Private GitHub repo using GITHUB_TOKEN
  const { token, repo, branch } = getGhConfig();
  if (!token) throw new Error("Chưa cấu hình GITHUB_TOKEN trên Vercel.");
  const resp = await fetch(
    `https://api.github.com/repos/${repo}/contents/data.enc?ref=${encodeURIComponent(branch)}`,
    { headers: ghHeaders(token, true) }
  );
  if (!resp.ok) throw new Error(`Không đọc được data.enc từ GitHub (HTTP ${resp.status}).`);
  const buf = Buffer.from(await resp.arrayBuffer());
  const hdr = parseDataEncHeader(buf);
  cachedHeader = hdr;
  cachedHeaderAt = Date.now();
  return hdr;
}

async function readGhJson(filePath, defaultVal) {
  const { token, repo, branch } = getGhConfig();
  if (!token) throw new Error("Chưa cấu hình GITHUB_TOKEN trên Vercel.");
  const url = `https://api.github.com/repos/${repo}/contents/${filePath}?ref=${encodeURIComponent(branch)}`;
  const resp = await fetch(url, { headers: ghHeaders(token, false) });
  if (resp.status === 404) return { data: defaultVal, sha: null };
  if (!resp.ok) throw new Error(`GitHub GET ${filePath} lỗi HTTP ${resp.status}`);
  const j = await resp.json();
  const raw = Buffer.from(j.content || "", "base64").toString("utf8");
  let parsed = defaultVal;
  try {
    parsed = JSON.parse(raw);
  } catch {}
  return { data: parsed, sha: j.sha };
}

async function writeGhJson(filePath, dataObj, sha, message) {
  const { token, repo, branch } = getGhConfig();
  if (!token) throw new Error("Chưa cấu hình GITHUB_TOKEN trên Vercel.");
  const url = `https://api.github.com/repos/${repo}/contents/${filePath}`;
  const b64 = Buffer.from(JSON.stringify(dataObj, null, 2), "utf8").toString("base64");
  const body = { message, content: b64, branch };
  if (sha) body.sha = sha;
  const resp = await fetch(url, {
    method: "PUT",
    headers: ghHeaders(token, false),
    body: JSON.stringify(body),
  });
  return resp;
}

async function mutateGhJson(filePath, defaultVal, mutator, commitMsg) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data, sha } = await readGhJson(filePath, defaultVal);
    const next = mutator(structuredClone(data));
    if (next && next.__abort) return next.result;
    const resp = await writeGhJson(filePath, next, sha, commitMsg);
    if (resp.ok) return next;
    if (resp.status === 409 && attempt < 2) continue;
    const txt = await resp.text().catch(() => "");
    throw new Error(`Không lưu được ${filePath} (HTTP ${resp.status}): ${txt.slice(0, 160)}`);
  }
  throw new Error("Xung đột ghi dữ liệu, vui lòng thử lại.");
}

async function verifyCaller(req) {
  const proof = String(req.headers["x-auth-proof"] || "").trim();
  const uNorm = String(req.headers["x-auth-user"] || "").trim().toLowerCase();
  if (!proof || !uNorm) return { ok: false, error: "Thiếu thông tin xác thực." };
  const hdr = await getDataEncHeader();
  if (!hdr.pHash || sha256Hex(proof) !== hdr.pHash) {
    return { ok: false, error: "Mã xác thực phiên không hợp lệ." };
  }
  // Resolve user record from baked header + cloud_state/users.json
  const baked = (hdr.users || []).find((x) => x.u_norm === uNorm);
  let cloudUser = null;
  try {
    const { data } = await readGhJson(USERS_FILE, { pending: [], users: [] });
    cloudUser = (data.users || []).find((x) => x.u_norm === uNorm);
  } catch {}
  const rec = cloudUser ? { ...(baked || {}), ...cloudUser } : baked;
  if (!rec) return { ok: false, error: "Tài khoản không tồn tại." };
  if (rec.status === "blocked" || rec.status === "rejected") {
    return { ok: false, error: "Tài khoản đã bị khóa." };
  }
  return { ok: true, user: rec, uNorm, isAdmin: rec.role === "admin" || uNorm === "npc\\hoangtb" };
}

function sendJson(res, status, obj) {
  res.status(status).setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.end(JSON.stringify(obj));
}

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "object") return req.body;
  try {
    return JSON.parse(String(req.body));
  } catch {
    return {};
  }
}

module.exports = async function handler(req, res) {
  try {
    const { token, repo, branch } = getGhConfig();
    const action = (req.query && req.query.action) || (req.body && req.body.action) || "";

    // 1. Public health/config check
    if (req.method === "GET" && action === "status") {
      return sendJson(res, 200, { ok: true, configured: Boolean(token), repo, branch });
    }

    if (!token) {
      return sendJson(res, 503, {
        ok: false,
        configured: false,
        error: "Chưa cấu hình biến GITHUB_TOKEN trên Vercel (Settings → Environment Variables).",
      });
    }

    // 2. Public single-user login lookup (returns ONLY that single user's encrypted envelope)
    if (req.method === "GET" && action === "auth_lookup") {
      const uNorm = String((req.query && req.query.u) || "").trim().toLowerCase();
      if (!uNorm) return sendJson(res, 400, { ok: false, error: "Thiếu tên tài khoản." });
      const { data } = await readGhJson(USERS_FILE, { pending: [], users: [] });
      const found = (data.users || []).find((x) => x.u_norm === uNorm);
      if (found) return sendJson(res, 200, { ok: true, found: true, user: found });
      const pend = (data.pending || []).find((x) => x.u_norm === uNorm);
      return sendJson(res, 200, { ok: true, found: false, pending: Boolean(pend) });
    }

    // 3. Public self-registration (zero plaintext password — only ECDH pubJwk + PBKDF2-encrypted privJwk)
    if (req.method === "POST" && action === "register") {
      const body = parseBody(req);
      const r = body.reqObj || {};
      const u = String(r.u || "").trim();
      const name = String(r.name || "").trim();
      const uNorm = u.toLowerCase();
      if (!u || /\s/.test(u) || u.length > 64) {
        return sendJson(res, 400, { ok: false, error: "Tên tài khoản không hợp lệ." });
      }
      if (!name || name.length > 120) {
        return sendJson(res, 400, { ok: false, error: "Vui lòng nhập Họ tên / Tổ công tác." });
      }
      if (!r.pubJwk || r.pubJwk.kty !== "EC" || !r.encPriv || !r.encPriv.salt || !r.encPriv.iv || !r.encPriv.ct) {
        return sendJson(res, 400, { ok: false, error: "Thiếu dữ liệu khóa bảo mật đăng ký." });
      }
      if (uNorm === "npc\\hoangtb") {
        return sendJson(res, 400, { ok: false, error: "Tài khoản quản trị mặc định đã tồn tại." });
      }

      const result = await mutateGhJson(
        USERS_FILE,
        { pending: [], users: [] },
        (st) => {
          st.pending = st.pending || [];
          st.users = st.users || [];
          const ex = st.users.find((x) => x.u_norm === uNorm);
          if (ex && ex.status === "active") {
            return { __abort: true, result: { error: "Tài khoản này đã tồn tại và đang hoạt động." } };
          }
          st.pending = st.pending.filter((x) => x.u_norm !== uNorm);
          st.pending.unshift({
            u,
            u_norm: uNorm,
            name,
            pubJwk: r.pubJwk,
            encPriv: r.encPriv,
            ts: r.ts || new Date().toLocaleString("vi-VN"),
            status: "pending",
          });
          if (st.pending.length > 100) st.pending = st.pending.slice(0, 100);
          return st;
        },
        `Dang ky tai khoan moi: ${u}`
      );
      if (result && result.error) return sendJson(res, 409, { ok: false, error: result.error });
      return sendJson(res, 200, {
        ok: true,
        message: "Đã gửi yêu cầu đăng ký tự động tới Quản trị viên (npc\\HoangTB)!",
      });
    }

    // ===== AUTHENTICATED ROUTES BELOW =====
    const auth = await verifyCaller(req);
    if (!auth.ok) return sendJson(res, 401, { ok: false, error: auth.error });

    // 4. Read shared encrypted updates (completed tasks, custom deadlines, fulltext notes, synced docs)
    if (req.method === "GET" && action === "shared") {
      const { data } = await readGhJson(SHARED_FILE, null);
      if (!data || !data.iv || !data.ct) return sendJson(res, 200, { ok: true, empty: true });
      return sendJson(res, 200, { ok: true, empty: false, enc: data });
    }

    // 5. Write shared encrypted updates
    if (req.method === "POST" && action === "save_shared") {
      const perms = auth.user.perms || [];
      const canWrite =
        auth.isAdmin ||
        auth.user.role === "approver" ||
        perms.includes("sync") ||
        perms.includes("deadlines");
      if (!canWrite) return sendJson(res, 403, { ok: false, error: "Tài khoản không có quyền lưu cập nhật chung." });
      const body = parseBody(req);
      if (!body.enc || !body.enc.iv || !body.enc.ct) {
        return sendJson(res, 400, { ok: false, error: "Thiếu dữ liệu mã hóa cập nhật." });
      }
      const nowStr = new Date().toLocaleString("vi-VN");
      const saved = await mutateGhJson(
        SHARED_FILE,
        {},
        () => ({
          iv: body.enc.iv,
          ct: body.enc.ct,
          updatedAt: nowStr,
          updatedBy: auth.user.u || auth.uNorm,
          note: String(body.note || "").slice(0, 120),
        }),
        `Cap nhat du lieu chung boi ${auth.user.u || auth.uNorm}`
      );
      return sendJson(res, 200, { ok: true, updatedAt: saved.updatedAt });
    }

    // 6. Authenticated user self password change (persists across ALL computers!)
    if (req.method === "POST" && action === "self_change_pw") {
      const body = parseBody(req);
      const upd = body.userRec || {};
      if (String(upd.u_norm || "").toLowerCase() !== auth.uNorm) {
        return sendJson(res, 403, { ok: false, error: "Chỉ có thể đổi mật khẩu của chính bạn." });
      }
      await mutateGhJson(
        USERS_FILE,
        { pending: [], users: [] },
        (st) => {
          st.users = st.users || [];
          const prev = st.users.find((x) => x.u_norm === auth.uNorm) || auth.user;
          st.users = st.users.filter((x) => x.u_norm !== auth.uNorm);
          st.users.push({
            ...prev,
            mode: "direct",
            salt: upd.salt,
            iv: upd.iv,
            wdek: upd.wdek,
            iters: upd.iters || 200000,
            updated: new Date().toLocaleString("vi-VN"),
          });
          return st;
        },
        `Doi mat khau tai khoan ${auth.user.u || auth.uNorm}`
      );
      return sendJson(res, 200, { ok: true });
    }

    // ===== ADMIN-ONLY ROUTES BELOW =====
    if (!auth.isAdmin) {
      return sendJson(res, 403, { ok: false, error: "Chỉ Quản trị viên mới có quyền thao tác mục này." });
    }

    // 7. List all pending requests & users
    if (req.method === "GET" && action === "admin_list") {
      const { data } = await readGhJson(USERS_FILE, { pending: [], users: [] });
      return sendJson(res, 200, {
        ok: true,
        pending: data.pending || [],
        users: data.users || [],
      });
    }

    // 8. Approve a pending registration (moves pending -> users, keeping encPriv so user can log in on ANY PC!)
    if (req.method === "POST" && action === "admin_approve") {
      const body = parseBody(req);
      const rec = body.userRec || {};
      const uNorm = String(rec.u_norm || "").trim().toLowerCase();
      if (!uNorm || !rec.wdek || !rec.iv) {
        return sendJson(res, 400, { ok: false, error: "Thiếu dữ liệu phê duyệt tài khoản." });
      }
      const next = await mutateGhJson(
        USERS_FILE,
        { pending: [], users: [] },
        (st) => {
          st.pending = st.pending || [];
          st.users = st.users || [];
          const pend = st.pending.find((x) => x.u_norm === uNorm);
          st.pending = st.pending.filter((x) => x.u_norm !== uNorm);
          st.users = st.users.filter((x) => x.u_norm !== uNorm);
          st.users.push({
            u: rec.u || (pend && pend.u) || uNorm,
            u_norm: uNorm,
            name: rec.name || (pend && pend.name) || uNorm,
            role: rec.role || "user",
            status: "active",
            perms: rec.perms || [],
            mode: rec.mode || "ecdh",
            ephPubJwk: rec.ephPubJwk || null,
            encPriv: rec.encPriv || (pend && pend.encPriv) || null,
            salt: rec.salt || null,
            iv: rec.iv,
            wdek: rec.wdek,
            iters: rec.iters || 200000,
            created: rec.created || new Date().toLocaleString("vi-VN"),
          });
          return st;
        },
        `Admin phe duyet tai khoan ${rec.u || uNorm}`
      );
      return sendJson(res, 200, { ok: true, pending: next.pending, users: next.users });
    }

    // 9. Reject / delete pending request
    if (req.method === "POST" && action === "admin_reject") {
      const body = parseBody(req);
      const uNorm = String(body.u_norm || "").trim().toLowerCase();
      const next = await mutateGhJson(
        USERS_FILE,
        { pending: [], users: [] },
        (st) => {
          st.pending = (st.pending || []).filter((x) => x.u_norm !== uNorm);
          return st;
        },
        `Tu choi yeu cau dang ky ${uNorm}`
      );
      return sendJson(res, 200, { ok: true, pending: next.pending, users: next.users });
    }

    // 10. Create / update / lock / unlock user
    if (req.method === "POST" && action === "admin_upsert_user") {
      const body = parseBody(req);
      const rec = body.userRec || {};
      const uNorm = String(rec.u_norm || "").trim().toLowerCase();
      if (!uNorm) return sendJson(res, 400, { ok: false, error: "Thiếu tên tài khoản." });
      const next = await mutateGhJson(
        USERS_FILE,
        { pending: [], users: [] },
        (st) => {
          st.users = st.users || [];
          const prev = st.users.find((x) => x.u_norm === uNorm) || {};
          const merged = { ...prev, ...rec, u_norm: uNorm, updated: new Date().toLocaleString("vi-VN") };
          if (uNorm === "npc\\hoangtb") {
            merged.role = "admin";
            merged.status = "active";
          }
          st.users = st.users.filter((x) => x.u_norm !== uNorm);
          st.users.push(merged);
          return st;
        },
        `Cap nhat phan quyen tai khoan ${rec.u || uNorm}`
      );
      return sendJson(res, 200, { ok: true, pending: next.pending, users: next.users });
    }

    // 11. Delete user
    if (req.method === "POST" && action === "admin_delete_user") {
      const body = parseBody(req);
      const uNorm = String(body.u_norm || "").trim().toLowerCase();
      if (!uNorm || uNorm === "npc\\hoangtb") {
        return sendJson(res, 400, { ok: false, error: "Không thể xóa tài khoản quản trị mặc định." });
      }
      const next = await mutateGhJson(
        USERS_FILE,
        { pending: [], users: [] },
        (st) => {
          st.users = (st.users || []).filter((x) => x.u_norm !== uNorm);
          return st;
        },
        `Xoa tai khoan ${uNorm}`
      );
      return sendJson(res, 200, { ok: true, pending: next.pending, users: next.users });
    }

    return sendJson(res, 400, { ok: false, error: "Hành động API không hợp lệ." });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err && err.message ? err.message : String(err) });
  }
};
