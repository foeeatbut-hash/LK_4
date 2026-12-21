// Многоразовые ссылки региональных представителей и жизненный цикл доступа (R04, п. 8).
import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface StoredRepLink {
  id: string;
  tokenHash: string;
  tokenPrefix: string;
  staffId: string;
  staffName: string;
  region: string;
  orgHint?: string;
  createdAt: string;
  expiresAt: string;
  revokedAt?: string;
  uses: number;
}

export interface PublicRepLink {
  id: string;
  tokenPrefix: string;
  staffId: string;
  staffName: string;
  region: string;
  orgHint?: string;
  createdAt: string;
  expiresAt: string;
  revokedAt?: string;
  uses: number;
}

export interface CreatedRepLink extends PublicRepLink {
  token: string;
}

/** Совместимость по имени типа с прежним кодом. */
export type RepLink = PublicRepLink & { token?: string };

export interface PendingAccessApplication {
  userId: string;
  fullName: string;
  email: string;
  phone: string;
  orgName: string;
  inn: string;
  city: string;
  repLinkId: string;
  repStaffId: string;
  repStaffName: string;
  region: string;
  status: 'pending' | 'confirmed' | 'rejected';
  createdAt: string;
  decidedAt?: string;
  rejectedReason?: string;
  crmId?: string;
}

interface RepLinksFile {
  repLinks: Array<StoredRepLink & { token?: string }>;
  applications: PendingAccessApplication[];
}

export function hashRepLinkToken(token: string): string {
  return createHash('sha256').update(token.trim(), 'utf8').digest('hex');
}

function hashesEqual(aHex: string, bHex: string): boolean {
  if (aHex.length !== bHex.length || aHex.length === 0) return false;
  try {
    return timingSafeEqual(Buffer.from(aHex, 'hex'), Buffer.from(bHex, 'hex'));
  } catch {
    return false;
  }
}

function toPublicLink(link: StoredRepLink): PublicRepLink {
  return {
    id: link.id,
    tokenPrefix: link.tokenPrefix,
    staffId: link.staffId,
    staffName: link.staffName,
    region: link.region,
    orgHint: link.orgHint,
    createdAt: link.createdAt,
    expiresAt: link.expiresAt,
    revokedAt: link.revokedAt,
    uses: link.uses,
  };
}

export class RepLinkStore {
  private readonly filePath: string;
  private repLinks: StoredRepLink[] = [];
  private applications: PendingAccessApplication[] = [];

  constructor(dataDir: string) {
    this.filePath = path.join(dataDir, 'rep-links.json');
    this.load();
  }

  private load(): void {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    if (!fs.existsSync(this.filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as RepLinksFile;
      let migrated = false;
      const rawLinks = Array.isArray(parsed.repLinks) ? parsed.repLinks : [];
      this.repLinks = rawLinks.map((raw) => {
        if (typeof raw.token === 'string' && raw.token.trim()) {
          migrated = true;
          const plain = raw.token.trim();
          return {
            id: raw.id,
            tokenHash: raw.tokenHash || hashRepLinkToken(plain),
            tokenPrefix: raw.tokenPrefix || plain.slice(0, 6),
            staffId: raw.staffId,
            staffName: raw.staffName,
            region: raw.region,
            orgHint: raw.orgHint,
            createdAt: raw.createdAt,
            expiresAt: raw.expiresAt,
            revokedAt: raw.revokedAt,
            uses: raw.uses ?? 0,
          };
        }
        return {
          id: raw.id,
          tokenHash: raw.tokenHash || '',
          tokenPrefix: raw.tokenPrefix || '',
          staffId: raw.staffId,
          staffName: raw.staffName,
          region: raw.region,
          orgHint: raw.orgHint,
          createdAt: raw.createdAt,
          expiresAt: raw.expiresAt,
          revokedAt: raw.revokedAt,
          uses: raw.uses ?? 0,
        };
      });
      this.applications = Array.isArray(parsed.applications) ? parsed.applications : [];
      if (migrated) this.save();
    } catch {
      this.repLinks = [];
      this.applications = [];
    }
  }

  private save(): void {
    const tmp = `${this.filePath}.tmp.${process.pid}`;
    // На диске хранятся только SHA-256 хеши токенов и 6-символьные префиксы, никогда не открытый токен.
    fs.writeFileSync(tmp, JSON.stringify({ repLinks: this.repLinks, applications: this.applications }, null, 2), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  listLinks(): PublicRepLink[] {
    return this.repLinks.map(toPublicLink);
  }

  createLink(input: {
    staffId: string;
    staffName: string;
    region: string;
    orgHint?: string;
    expiresInDays?: number;
  }): CreatedRepLink {
    const now = Date.now();
    const days = input.expiresInDays && input.expiresInDays > 0 ? input.expiresInDays : 90;
    const token = randomBytes(24).toString('base64url');
    const stored: StoredRepLink = {
      id: `repl_${randomUUID().replace(/-/g, '').slice(0, 12)}`,
      tokenHash: hashRepLinkToken(token),
      tokenPrefix: token.slice(0, 6),
      staffId: input.staffId,
      staffName: input.staffName,
      region: input.region.trim() || 'РФ',
      orgHint: input.orgHint?.trim() || undefined,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + days * 86_400_000).toISOString(),
      uses: 0,
    };
    this.repLinks.unshift(stored);
    this.save();
    return { ...toPublicLink(stored), token };
  }

  revokeLink(id: string): PublicRepLink | null {
    const found = this.repLinks.find((l) => l.id === id);
    if (!found) return null;
    if (!found.revokedAt) {
      found.revokedAt = new Date().toISOString();
      this.save();
    }
    return toPublicLink(found);
  }

  findActiveByToken(token: string, nowMs = Date.now()): PublicRepLink | null {
    const trimmed = token.trim();
    if (!trimmed) return null;
    const targetHash = hashRepLinkToken(trimmed);
    const found = this.repLinks.find((l) => hashesEqual(l.tokenHash, targetHash));
    if (!found) return null;
    if (found.revokedAt) return null;
    if (Date.parse(found.expiresAt) < nowMs) return null;
    return toPublicLink(found);
  }

  incrementUses(id: string): void {
    const found = this.repLinks.find((l) => l.id === id);
    if (!found) return;
    found.uses += 1;
    this.save();
  }

  addApplication(app: PendingAccessApplication): void {
    this.applications = this.applications.filter((a) => a.userId !== app.userId);
    this.applications.unshift(app);
    this.save();
  }

  listApplications(status?: 'pending' | 'confirmed' | 'rejected'): PendingAccessApplication[] {
    const list = status ? this.applications.filter((a) => a.status === status) : this.applications;
    return list.map((a) => ({ ...a }));
  }

  getApplication(userId: string): PendingAccessApplication | null {
    const found = this.applications.find((a) => a.userId === userId);
    return found ? { ...found } : null;
  }

  updateApplication(userId: string, patch: Partial<PendingAccessApplication>): PendingAccessApplication | null {
    const found = this.applications.find((a) => a.userId === userId);
    if (!found) return null;
    Object.assign(found, patch);
    this.save();
    return { ...found };
  }

  markConfirmed(userId: string, crmId?: string): PendingAccessApplication | null {
    const found = this.applications.find((a) => a.userId === userId);
    if (!found) return null;
    found.status = 'confirmed';
    found.decidedAt = new Date().toISOString();
    if (crmId) found.crmId = crmId;
    this.save();
    return { ...found };
  }

  markRejected(userId: string, reason: string): PendingAccessApplication | null {
    const found = this.applications.find((a) => a.userId === userId);
    if (!found) return null;
    found.status = 'rejected';
    found.decidedAt = new Date().toISOString();
    found.rejectedReason = reason;
    this.save();
    return { ...found };
  }
}
