/**
 * 项目主体基线包（12-29 团队协作改造）：纯规则 + 零依赖 ZIP（store 方式，不压缩）。
 *
 * 用途：管理员把项目「主体」导出成基线包（zip + manifest），团队/服务器拿到后下载、扩展、再提交。
 * 包内文件：manifest.json、project.json、README.md、extensions.md、knowledge/master.md。
 * ⛔ 不引第三方 zip 库：store-only ZIP 结构简单稳定（本地文件头 + 中央目录 + EOCD），
 *    在 Node 与浏览器/测试里都能跑；解压由通用工具（Windows/macOS/Linux 自带）完成。
 */

const encoder = new TextEncoder();

/** CRC32 查表（ZIP 校验用）。 */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function toBytes(value) {
  if (value instanceof Uint8Array) return value;
  return encoder.encode(String(value ?? ""));
}

/**
 * 生成 store-only ZIP 字节流。
 * @param {Array<{name: string, data: string | Uint8Array}>} entries
 * @returns {Uint8Array}
 */
export function buildStoreZip(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of list) {
    const nameBytes = encoder.encode(String(entry?.name ?? "").replace(/^\/+/, ""));
    const data = toBytes(entry?.data);
    const crc = crc32(data);
    /* 本地文件头（30 字节 + 文件名） */
    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);        // version needed
    lv.setUint16(6, 0x0800, true);    // UTF-8 文件名
    lv.setUint16(8, 0, true);         // method 0 = store
    lv.setUint16(10, 0, true);        // mod time
    lv.setUint16(12, 0x21, true);     // mod date (1980-01-01 合理占位)
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);
    chunks.push(local, data);
    /* 中央目录记录（46 字节 + 文件名） */
    const cd = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);        // version made by
    cv.setUint16(6, 20, true);        // version needed
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x21, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cd.set(nameBytes, 46);
    central.push(cd);
    offset += local.length + data.length;
  }
  const centralSize = central.reduce((n, piece) => n + piece.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, list.length, true);
  ev.setUint16(10, list.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);
  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const piece of [...chunks, ...central, eocd]) { out.set(piece, pos); pos += piece.length; }
  return out;
}

/** Uint8Array → base64（不依赖 Buffer，渲染层/测试都能用）。 */
export function bytesToBase64(bytes) {
  const data = toBytes(bytes);
  let binary = "";
  const step = 0x8000;
  for (let i = 0; i < data.length; i += step) binary += String.fromCharCode(...data.subarray(i, i + step));
  if (typeof Buffer !== "undefined") return Buffer.from(binary, "binary").toString("base64");
  return btoa(binary);
}

/** base64 → Uint8Array。 */
export function base64ToBytes(base64) {
  const raw = String(base64 ?? "");
  if (typeof Buffer !== "undefined") return new Uint8Array(Buffer.from(raw, "base64"));
  const binary = atob(raw);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

/** 生成基线 manifest（可读 JSON）：项目主体/扩展点/交付物/主档记忆摘要/包内文件清单。 */
export function buildBaselineManifest(project, options = {}) {
  const p = project && typeof project === "object" ? project : {};
  const knowledge = Array.isArray(options.knowledge) ? options.knowledge : [];
  const version = String(p.baselineVersion ?? "").trim() || "baseline";
  const master = knowledge
    .filter((k) => k && k.scope === "master")
    .map((k) => ({ title: String(k.title ?? ""), content: String(k.content ?? "").slice(0, 4000), authority: String(k.authority ?? "proposed") }));
  const files = ["manifest.json", "project.json", "README.md", "extensions.md", "knowledge/master.md"];
  return {
    format: "codex-harness-baseline@1",
    exportedAt: new Date(Number(options.now) || Date.now()).toISOString(),
    exportedBy: String(options.exportedBy ?? ""),
    project: {
      id: String(p.id ?? ""), code: String(p.code ?? ""), name: String(p.name ?? ""),
      description: String(p.description ?? ""), repo: String(p.repo ?? ""), baselineVersion: version,
      extensions: String(p.extensions ?? ""), startDate: String(p.startDate ?? ""), targetDate: String(p.targetDate ?? ""),
    },
    subsystems: (Array.isArray(p.subsystems) ? p.subsystems : []).map((s) => ({ id: String(s.id ?? ""), name: String(s.name ?? ""), vendorCompanyId: String(s.vendorCompanyId ?? "") })),
    deliverables: (Array.isArray(p.deliverables) ? p.deliverables : []).map((d) => ({ id: String(d.id ?? ""), name: String(d.name ?? ""), status: String(d.status ?? ""), subsystemId: String(d.subsystemId ?? "") })),
    masterKnowledge: master,
    files,
  };
}

function safeName(value, fallback) {
  const cleaned = String(value ?? "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}

/** 生成项目主体基线包（manifest + zip 字节）。返回 `{ filename, manifest, bytes }`。 */
export function buildBaselinePackage(project, options = {}) {
  const p = project && typeof project === "object" ? project : {};
  const manifest = buildBaselineManifest(p, options);
  const master = (Array.isArray(options.knowledge) ? options.knowledge : []).filter((k) => k && k.scope === "master");
  const readme = [
    `# ${manifest.project.name}（${manifest.project.code}）`,
    "",
    manifest.project.description || "（暂无项目说明）",
    "",
    `- 基线版本：${manifest.project.baselineVersion}`,
    manifest.project.repo ? `- 主体来源：${manifest.project.repo}` : "",
    `- 导出时间：${manifest.exportedAt}`,
    "",
    "## 包内文件",
    ...manifest.files.map((f) => `- ${f}`),
    "",
    "拓展完成后，请把改动的文件与说明重新打包提交给管理员审核（见团队协作门户）。",
  ].filter((line, i, arr) => !(line === "" && arr[i - 1] === "")).join("\n");
  const extensions = String(p.extensions ?? "").trim() || "（项目尚未填写扩展点与接口约定）";
  const masterMd = master.length === 0
    ? "（暂无已发布的甲方主档记忆）"
    : master.map((k) => `## ${k.title}\n\n- 权威等级：${k.authority}\n\n${k.content}\n`).join("\n");
  const entries = [
    { name: "manifest.json", data: `${JSON.stringify(manifest, null, 2)}\n` },
    { name: "project.json", data: `${JSON.stringify(p, null, 2)}\n` },
    { name: "README.md", data: `${readme}\n` },
    { name: "extensions.md", data: `# 扩展点与接口约定\n\n${extensions}\n` },
    { name: "knowledge/master.md", data: `${masterMd}\n` },
  ];
  const filename = `${safeName(p.code, "project")}-${safeName(manifest.project.baselineVersion, "baseline")}.zip`;
  return { filename, manifest, bytes: buildStoreZip(entries) };
}
