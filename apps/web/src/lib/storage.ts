import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB per PRD
const SIGNED_URL_TTL_SECONDS = 10 * 60; // 10 minutes per PRD

const SIGNING_SECRET =
  process.env.RECEIPT_SIGNING_SECRET ?? 'famsaving-local-receipt-signing-secret-v1';

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
};

function getStorageRoot(): string {
  if (process.env.STORAGE_DIR) {
    return path.resolve(process.env.STORAGE_DIR);
  }
  const cwd = process.cwd();
  const rootCandidate = cwd.endsWith(path.join('apps', 'web'))
    ? path.resolve(cwd, '../..', '.storage', 'receipts')
    : path.resolve(cwd, '.storage', 'receipts');
  return rootCandidate;
}

export function savePrivateReceipt(
  buffer: Buffer,
  originalName: string,
  subFolder: string,
): { relativePath: string; sha256: string; mimeType: string } {
  if (buffer.byteLength === 0) {
    throw new Error('Add a photo of your receipt.');
  }
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error('Receipt file must be 10 MB or smaller.');
  }

  const ext = (path.extname(originalName).toLowerCase() || '.jpg').replace(/[^a-z0-9.]/g, '');
  const safeExt = MIME_BY_EXT[ext] ? ext : '.jpg';
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const fileName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`;
  const safeFolder = subFolder.replace(/[^a-zA-Z0-9/_-]/g, '');
  const relativePath = path.posix.join(safeFolder, fileName);

  const root = getStorageRoot();
  const fullPath = path.resolve(root, relativePath);
  if (!fullPath.startsWith(root)) {
    throw new Error('Invalid storage path');
  }

  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, buffer);

  return {
    relativePath,
    sha256,
    mimeType: MIME_BY_EXT[safeExt],
  };
}

export function createSignedReceiptUrl(relativePath: string, viewerProfileId: string): string {
  const exp = Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SECONDS;
  const payload = `${relativePath}|${viewerProfileId}|${exp}`;
  const sig = crypto.createHmac('sha256', SIGNING_SECRET).update(payload).digest('hex');
  const encodedPath = relativePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `/api/receipts/${encodedPath}?uid=${encodeURIComponent(viewerProfileId)}&exp=${exp}&sig=${sig}`;
}

export function verifySignedReceiptUrl(
  relativePath: string,
  uid: string,
  exp: number,
  sig: string,
): boolean {
  if (!uid || !exp || !sig) return false;
  const now = Math.floor(Date.now() / 1000);
  if (now > exp) return false;
  const payload = `${relativePath}|${uid}|${exp}`;
  const expected = crypto.createHmac('sha256', SIGNING_SECRET).update(payload).digest('hex');
  const a = Buffer.from(sig, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function readPrivateReceipt(relativePath: string): { buffer: Buffer; mimeType: string } | null {
  const root = getStorageRoot();
  const fullPath = path.resolve(root, relativePath);
  if (!fullPath.startsWith(root) || !fs.existsSync(fullPath)) {
    return null;
  }
  const ext = path.extname(fullPath).toLowerCase();
  return {
    buffer: fs.readFileSync(fullPath),
    mimeType: MIME_BY_EXT[ext] ?? 'application/octet-stream',
  };
}
