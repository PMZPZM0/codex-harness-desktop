/**
 * 团队协作 · JSON 文件存储（零依赖；临时文件 + rename 原子写）。
 * 数据默认落 <project>/data/store.json（可用 TEAM_COLLAB_DATA 覆盖），含上传的基线包/提交包字节。
 * ⛔ 本地试验用单文件存储；真正上线换数据库/对象存储时只需替换本模块。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

/** 数据目录（TEAM_COLLAB_DATA 优先；默认 team-collab/data）。 */
export function dataDir(override) {
  const custom = String(override ?? process.env.TEAM_COLLAB_DATA ?? "").trim();
  return custom ? path.resolve(custom) : path.join(ROOT, "data");
}

/** 空库结构。 */
export function emptyDb() {
  return {
    version: 1,
    users: [], sessions: [],
    projects: [], baselines: [], submissions: [],
    records: [], memory: [],
    apiKeys: [], audits: [],
    /* 12-29 Web 端收件箱中转：收件箱登记 + 消息（按目标收件箱投递，来源/目标标识 + 状态）。 */
    inboxes: [], inboxMessages: [],
    seq: { project: 0, submission: 0 },
  };
}

/** 读库（缺失/损坏返回空库，不让服务起不来）。 */
export function loadDb(dir) {
  const file = path.join(dataDir(dir), "store.json");
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!raw || typeof raw !== "object") return emptyDb();
    const base = emptyDb();
    return { ...base, ...raw, seq: { ...base.seq, ...(raw.seq ?? {}) } };
  } catch {
    return emptyDb();
  }
}

/** 写库（原子写；目录不存在自动建）。 */
export function saveDb(dir, db) {
  const dirPath = dataDir(dir);
  fs.mkdirSync(dirPath, { recursive: true });
  const file = path.join(dirPath, "store.json");
  const tmp = `${file}.${process.pid}.tmp`;
  db.updatedAt = Date.now();
  fs.writeFileSync(tmp, `${JSON.stringify(db)}\n`, { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, file);
}

/** 生成带前缀短 id。 */
export function uid(prefix) {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

/** 写审计（上限 1000 条），调用方随后 saveDb。 */
export function audit(db, actor, action, detail) {
  db.audits.push({ at: Date.now(), actor: String(actor ?? "system"), action: String(action ?? ""), detail: String(detail ?? "").slice(0, 400) });
  if (db.audits.length > 1000) db.audits.splice(0, db.audits.length - 1000);
}

/** base64 → Buffer（⛔ 严格：非法字符/空串返回 null；不宽松吞垃圾）。 */
export function base64Buffer(raw) {
  const text = String(raw ?? "").replace(/\s+/g, "");
  if (!text) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text) || text.length % 4 !== 0) return null;
  try {
    const buf = Buffer.from(text, "base64");
    return buf.length > 0 ? buf : null;
  } catch {
    return null;
  }
}
