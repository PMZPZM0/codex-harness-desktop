/**
 * 零依赖 zip 打包 / 单文件读取（12-28，智能体备份用）。
 *
 * 与 `zip-extract.ts`（解压）配套：项目不引 zip 依赖，用 node:zlib 的 deflateRawSync 就够。
 * 支持：UTF-8 文件名（flags bit 11）、store(0) / deflate(8)；压缩后不变小则自动退回 store。
 * ⛔ 不写 zip64 / 加密 / 分卷 —— 备份包远小于 4GB。
 */
import fs from "node:fs/promises";
import zlib from "node:zlib";
import { promisify } from "node:util";

const LOC_SIG = 0x04034b50;
const CEN_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const UTF8_FLAG = 0x0800;
const deflateRawAsync = promisify(zlib.deflateRaw);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

/** 计算 CRC-32（IEEE）：zip 的本地头与中央目录都要写这个校验值。 */
export function crc32(buffer: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date: Date): { time: number; date: number } {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = Math.max(1980, d.getFullYear());
  return {
    time: ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((Math.floor(d.getSeconds() / 2)) & 0x1f),
    date: (((year - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0x0f) << 5) | (d.getDate() & 0x1f),
  };
}

/**
 * 打包为 zip（异步，返回 Buffer）。entries 的 name 用 `/` 分隔且不要以 `/` 开头。
 * ⛔ 12-28 审查补齐：压缩改用异步 deflateRaw + 每 32 条让出一次事件循环 ——
 *    技能目录 ~55MB / 引擎会话数百 MB 时不再同步卡死主进程（IPC / 回合事件照常处理）。
 */
export async function createZip(entries: Array<{ name: string; data: Buffer }>, when: Date = new Date()): Promise<Buffer> {
  const { time, date } = dosDateTime(when);
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index];
    const name = String(entry.name ?? "").replace(/\\/g, "/").replace(/^\/+/, "");
    if (!name) continue;
    const raw = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data ?? "");
    const nameBuf = Buffer.from(name, "utf8");
    let deflated: Buffer = raw;
    try { deflated = await deflateRawAsync(raw); } catch { deflated = raw; }
    const useDeflate = deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(LOC_SIG, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(UTF8_FLAG, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(CEN_SIG, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(UTF8_FLAG, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    locals.push(local, body);
    centrals.push(central);
    offset += local.length + body.length;
    if (index % 32 === 31) await new Promise<void>((resolve) => setImmediate(resolve));
  }

  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(centrals.length, 8);
  eocd.writeUInt16LE(centrals.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, eocd]);
}

function findEocd(buffer: Buffer): number {
  const min = Math.max(0, buffer.length - 65557);
  for (let i = buffer.length - 22; i >= min; i -= 1) {
    if (buffer.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

/** 从 zip 缓冲里读单个条目（不落盘；找不到或损坏返回 null）。 */
export function readZipEntry(buffer: Buffer, wantedName: string): Buffer | null {
  const eocd = findEocd(buffer);
  if (eocd < 0) return null;
  const total = buffer.readUInt16LE(eocd + 10);
  let cursor = buffer.readUInt32LE(eocd + 16);
  for (let i = 0; i < total; i += 1) {
    if (cursor + 46 > buffer.length || buffer.readUInt32LE(cursor) !== CEN_SIG) break;
    const method = buffer.readUInt16LE(cursor + 10);
    const compSize = buffer.readUInt32LE(cursor + 20);
    const nameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localOffset = buffer.readUInt32LE(cursor + 42);
    const name = buffer.toString("utf8", cursor + 46, cursor + 46 + nameLen);
    cursor += 46 + nameLen + extraLen + commentLen;
    if (name !== wantedName) continue;
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOC_SIG) return null;
    const locNameLen = buffer.readUInt16LE(localOffset + 26);
    const locExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + locNameLen + locExtraLen;
    const raw = buffer.subarray(dataStart, dataStart + compSize);
    try {
      if (method === 0) return Buffer.from(raw);
      if (method === 8) return zlib.inflateRawSync(raw);
      return null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * 从磁盘上的 zip 文件里只读回单个条目（不整包读入）。
 * 用于备份列表读 `meta.json`：整包可能几十 MB，列表刷新若逐个整包读入会白占大量内存。
 * 找不到 / 损坏 / 不支持的压缩方式返回 null。
 */
export async function readZipEntryFromFile(filePath: string, wantedName: string): Promise<Buffer | null> {
  const handle = await fs.open(filePath, "r");
  try {
    const stat = await handle.stat();
    if (stat.size < 22) return null;
    const tailLen = Math.min(stat.size, 65557);
    const tail = Buffer.alloc(tailLen);
    await handle.read(tail, 0, tailLen, stat.size - tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i -= 1) {
      if (tail.readUInt32LE(i) === EOCD_SIG) { eocd = i; break; }
    }
    if (eocd < 0) return null;
    const total = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOffset = tail.readUInt32LE(eocd + 16);
    if (cdOffset + cdSize > stat.size || cdSize > 64 * 1024 * 1024) return null;
    const cd = Buffer.alloc(cdSize);
    await handle.read(cd, 0, cdSize, cdOffset);
    let cursor = 0;
    for (let i = 0; i < total; i += 1) {
      if (cursor + 46 > cd.length || cd.readUInt32LE(cursor) !== CEN_SIG) break;
      const method = cd.readUInt16LE(cursor + 10);
      const compSize = cd.readUInt32LE(cursor + 20);
      const nameLen = cd.readUInt16LE(cursor + 28);
      const extraLen = cd.readUInt16LE(cursor + 30);
      const commentLen = cd.readUInt16LE(cursor + 32);
      const localOffset = cd.readUInt32LE(cursor + 42);
      const name = cd.toString("utf8", cursor + 46, cursor + 46 + nameLen);
      cursor += 46 + nameLen + extraLen + commentLen;
      if (name !== wantedName) continue;
      if (localOffset + 30 > stat.size) return null;
      const localHead = Buffer.alloc(30);
      await handle.read(localHead, 0, 30, localOffset);
      if (localHead.readUInt32LE(0) !== LOC_SIG) return null;
      const locNameLen = localHead.readUInt16LE(26);
      const locExtraLen = localHead.readUInt16LE(28);
      const dataStart = localOffset + 30 + locNameLen + locExtraLen;
      if (dataStart + compSize > stat.size) return null;
      const raw = Buffer.alloc(compSize);
      await handle.read(raw, 0, compSize, dataStart);
      try {
        if (method === 0) return raw;
        if (method === 8) return zlib.inflateRawSync(raw);
        return null;
      } catch {
        return null;
      }
    }
    return null;
  } finally {
    await handle.close().catch(() => undefined);
  }
}
