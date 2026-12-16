import crypto from 'node:crypto';
import { getCachedSigningSecret, getRuntimeBindings, isCloudflareWorkersRuntime } from './cf-env';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // 10 MB per PRD
const SIGNED_URL_TTL_SECONDS = 10 * 60; // 10 minutes per PRD

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
};

function getExt(fileName: string): string {
  const match = /\.[a-z0-9]+$/i.exec(fileName);
  const ext = match ? match[0].toLowerCase() : '.jpg';
  return MIME_BY_EXT[ext] ? ext : '.jpg';
}

function getSigningSecretSync(): string {
  return (
    getCachedSigningSecret() ??
    process.env.RECEIPT_SIGNING_SECRET ??
    'famsaving-local-receipt-signing-secret-v1'
  );
}

async function getSigningSecret(): Promise<string> {
  const bindings = await getRuntimeBindings();
  return (
    bindings.RECEIPT_SIGNING_SECRET ??
    process.env.RECEIPT_SIGNING_SECRET ??
    'famsaving-local-receipt-signing-secret-v1'
  );
}

/**
 * Generates a crisp branded SVG receipt on the fly for seeded `demo/*.svg` entries
 * so demo data displays clean receipts immediately without needing pre-uploaded files.
 */
function renderDemoReceiptSvg(relativePath: string): Buffer {
  const base = relativePath.replace(/^demo\//, '').replace(/\.svg$/i, '');
  const parts = base.split('-');
  const label = parts[0] === 'pending' ? parts[1] ?? 'Member' : parts[0] ?? 'Member';
  const titleName = label.charAt(0).toUpperCase() + label.slice(1);
  const amountNum = Number(parts[parts.length - 1] ?? 100000);
  const amountText = Number.isFinite(amountNum)
    ? `UGX ${amountNum.toLocaleString('en-US')}`
    : 'UGX 100,000';
  const dateMatch = /(\d{4}-\d{2}-\d{2})/.exec(base);
  const dateText = dateMatch ? dateMatch[1] : '2027-03-18';
  const subtitle = base.startsWith('loan-') ? 'Loan Transfer Receipt' : 'Mobile Money / Bank Deposit';

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="780" viewBox="0 0 600 780">
  <rect width="600" height="780" fill="#FBF8F1"/>
  <rect x="36" y="36" width="528" height="708" rx="20" fill="#FFFFFF" stroke="#E3DED2" stroke-width="2"/>
  <rect x="36" y="36" width="528" height="96" rx="20" fill="#155E3B"/>
  <rect x="36" y="100" width="528" height="32" fill="#155E3B"/>
  <text x="72" y="96" font-family="system-ui, sans-serif" font-size="26" font-weight="700" fill="#FBF8F1">Payment Receipt</text>
  <text x="72" y="186" font-family="system-ui, sans-serif" font-size="16" fill="#4F5E55">MEMBER / REFERENCE</text>
  <text x="72" y="218" font-family="system-ui, sans-serif" font-size="26" font-weight="700" fill="#17231C">${titleName} — FamSaving</text>
  <text x="72" y="254" font-family="system-ui, sans-serif" font-size="18" fill="#4F5E55">${subtitle}</text>
  <line x1="72" y1="296" x2="528" y2="296" stroke="#E3DED2" stroke-width="2"/>
  <text x="72" y="346" font-family="system-ui, sans-serif" font-size="16" fill="#4F5E55">AMOUNT</text>
  <text x="72" y="402" font-family="system-ui, sans-serif" font-size="42" font-weight="700" fill="#155E3B">${amountText}</text>
  <line x1="72" y1="444" x2="528" y2="444" stroke="#E3DED2" stroke-width="2"/>
  <text x="72" y="492" font-family="system-ui, sans-serif" font-size="16" fill="#4F5E55">DATE</text>
  <text x="72" y="524" font-family="system-ui, sans-serif" font-size="22" font-weight="600" fill="#17231C">${dateText}</text>
  <text x="72" y="582" font-family="system-ui, sans-serif" font-size="16" fill="#4F5E55">DESTINATION</text>
  <text x="72" y="614" font-family="system-ui, sans-serif" font-size="20" font-weight="600" fill="#17231C">Family Savings Unit Trust Account</text>
  <rect x="72" y="660" width="160" height="40" rx="8" fill="#E6F0EA"/>
  <text x="102" y="686" font-family="system-ui, sans-serif" font-size="16" font-weight="700" fill="#155E3B">CONFIRMED</text>
</svg>`;
  return Buffer.from(svg, 'utf8');
}

/**
 * Stores a private receipt file in priority order:
 * 1. Cloudflare R2 binding (`RECEIPTS_BUCKET`)
 * 2. Supabase Storage private `receipts` bucket (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`)
 * 3. Local filesystem `.storage/receipts` (Node.js local dev only)
 */
export async function savePrivateReceipt(
  buffer: Buffer,
  originalName: string,
  subFolder: string,
): Promise<{ relativePath: string; sha256: string; mimeType: string }> {
  if (buffer.byteLength === 0) {
    throw new Error('Add a photo of your receipt.');
  }
  if (buffer.byteLength > MAX_UPLOAD_BYTES) {
    throw new Error('Receipt file must be 10 MB or smaller.');
  }

  const safeExt = getExt(originalName);
  const mimeType = MIME_BY_EXT[safeExt];
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const fileName = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}${safeExt}`;
  const safeFolder = subFolder.replace(/[^a-zA-Z0-9/_-]/g, '').replace(/^\/+|\/+$/g, '');
  const relativePath = safeFolder ? `${safeFolder}/${fileName}` : fileName;

  const bindings = await getRuntimeBindings();

  // 1. Cloudflare R2 bucket
  if (bindings.RECEIPTS_BUCKET) {
    await bindings.RECEIPTS_BUCKET.put(relativePath, new Uint8Array(buffer), {
      httpMetadata: { contentType: mimeType },
    });
    return { relativePath, sha256, mimeType };
  }

  // 2. Supabase private `receipts` bucket via Storage REST API
  if (bindings.SUPABASE_URL && bindings.SUPABASE_SERVICE_ROLE_KEY) {
    const uploadUrl = `${bindings.SUPABASE_URL.replace(/\/$/, '')}/storage/v1/object/receipts/${relativePath}`;
    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${bindings.SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: bindings.SUPABASE_SERVICE_ROLE_KEY,
        'Content-Type': mimeType,
        'x-upsert': 'true',
      },
      body: new Uint8Array(buffer),
    });
    if (!res.ok) {
      const detail = await res.text().catch(() => res.statusText);
      throw new Error(`Could not upload receipt to storage (${res.status}): ${detail}`);
    }
    return { relativePath, sha256, mimeType };
  }

  // 3. Local disk fallback (Node.js dev)
  if (isCloudflareWorkersRuntime()) {
    throw new Error('Receipt storage is not configured (bind RECEIPTS_BUCKET or set SUPABASE_SERVICE_ROLE_KEY).');
  }

  const fs = await import('node:fs');
  const path = await import('node:path');
  const cwd = process.cwd();
  const root = process.env.STORAGE_DIR
    ? path.resolve(process.env.STORAGE_DIR)
    : cwd.endsWith(path.join('apps', 'web'))
      ? path.resolve(cwd, '../..', '.storage', 'receipts')
      : path.resolve(cwd, '.storage', 'receipts');
  const fullPath = path.resolve(root, relativePath);
  if (!fullPath.startsWith(root)) {
    throw new Error('Invalid storage path');
  }
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, buffer);

  return { relativePath, sha256, mimeType };
}

export function createSignedReceiptUrl(
  relativePath: string,
  viewerProfileId: string,
  secretOverride?: string,
): string {
  const exp = Math.floor(Date.now() / 1000) + SIGNED_URL_TTL_SECONDS;
  const payload = `${relativePath}|${viewerProfileId}|${exp}`;
  const sig = crypto
    .createHmac('sha256', secretOverride ?? getSigningSecretSync())
    .update(payload)
    .digest('hex');
  const encodedPath = relativePath
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `/api/receipts/${encodedPath}?uid=${encodeURIComponent(viewerProfileId)}&exp=${exp}&sig=${sig}`;
}

export async function verifySignedReceiptUrl(
  relativePath: string,
  uid: string,
  exp: number,
  sig: string,
): Promise<boolean> {
  if (!uid || !exp || !sig) return false;
  const now = Math.floor(Date.now() / 1000);
  if (now > exp) return false;
  const secret = await getSigningSecret();
  const payload = `${relativePath}|${uid}|${exp}`;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  const a = Buffer.from(sig, 'hex');
  const b = Buffer.from(expected, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function readPrivateReceipt(
  relativePath: string,
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (relativePath.includes('..')) return null;
  const ext = getExt(relativePath);
  const fallbackMime = MIME_BY_EXT[ext] ?? 'application/octet-stream';
  const bindings = await getRuntimeBindings();

  // 1. Cloudflare R2 bucket
  if (bindings.RECEIPTS_BUCKET) {
    const obj = await bindings.RECEIPTS_BUCKET.get(relativePath);
    if (obj) {
      const ab = await obj.arrayBuffer();
      return {
        buffer: Buffer.from(ab),
        mimeType: obj.httpMetadata?.contentType ?? fallbackMime,
      };
    }
  }

  // 2. Supabase Storage private `receipts` bucket
  if (bindings.SUPABASE_URL && bindings.SUPABASE_SERVICE_ROLE_KEY) {
    const downloadUrl = `${bindings.SUPABASE_URL.replace(/\/$/, '')}/storage/v1/object/receipts/${relativePath}`;
    const res = await fetch(downloadUrl, {
      headers: {
        Authorization: `Bearer ${bindings.SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: bindings.SUPABASE_SERVICE_ROLE_KEY,
      },
    });
    if (res.ok) {
      const ab = await res.arrayBuffer();
      return {
        buffer: Buffer.from(ab),
        mimeType: res.headers.get('content-type') ?? fallbackMime,
      };
    }
  }

  // 3. Local filesystem fallback (Node.js dev)
  if (!isCloudflareWorkersRuntime()) {
    try {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const cwd = process.cwd();
      const root = process.env.STORAGE_DIR
        ? path.resolve(process.env.STORAGE_DIR)
        : cwd.endsWith(path.join('apps', 'web'))
          ? path.resolve(cwd, '../..', '.storage', 'receipts')
          : path.resolve(cwd, '.storage', 'receipts');
      const fullPath = path.resolve(root, relativePath);
      if (fullPath.startsWith(root) && fs.existsSync(fullPath)) {
        return { buffer: fs.readFileSync(fullPath), mimeType: fallbackMime };
      }
    } catch {
      // ignore
    }
  }

  // 4. Demo SVG fallback for seeded sample receipts
  if (relativePath.startsWith('demo/') && relativePath.endsWith('.svg')) {
    return {
      buffer: renderDemoReceiptSvg(relativePath),
      mimeType: 'image/svg+xml',
    };
  }

  return null;
}
