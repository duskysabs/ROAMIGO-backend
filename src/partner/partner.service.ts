import { Injectable, UnauthorizedException, HttpException, BadRequestException } from '@nestjs/common';
import { randomBytes, createHash } from 'node:crypto';
import { IsString, Length, IsISO8601 } from 'class-validator';
import { PrismaService } from '../prisma/prisma.service.js';
import { PackageStatus } from '../generated/prisma/enums.js';
import { requireMasterDataAdmin, auditMasterData } from '../common/master-data-audit.js';
import { advancePolicyContract, readAdvancePolicy } from '../booking-options/advance-policy.js';
export class CreatePartnerKeyDto {
  @IsString() @Length(2, 100) name!: string;
  @IsISO8601({ strict: true }) expiresAt!: string;
}
export const hashPartnerKey = (secret: string) => createHash('sha256').update(secret).digest('hex');
type KeyRow = { id: string; name: string; prefix: string; expiresAt: Date; revokedAt: Date | null; createdAt: Date; lastUsedAt: Date | null; requestCount: string };

@Injectable()
export class PartnerService {
  constructor(private readonly prisma: PrismaService) {}
  async list(actor: string) {
    return this.prisma.$transaction(async tx => {
      await requireMasterDataAdmin(tx, actor);
      return tx.$queryRaw<KeyRow[]>`SELECT id, name, prefix, expires_at AS "expiresAt", revoked_at AS "revokedAt", created_at AS "createdAt", last_used_at AS "lastUsedAt", request_count::text AS "requestCount" FROM public.partner_api_key ORDER BY created_at DESC LIMIT 100`;
    });
  }
  async create(actor: string, dto: CreatePartnerKeyDto) {
    const expires = new Date(dto.expiresAt);
    if (dto.name.trim().length < 2 || !Number.isFinite(expires.getTime()) || expires <= new Date() || expires.getTime() > Date.now() + 365 * 86400000) throw new BadRequestException('Enter a name and an expiry within the next 365 days.');
    const secret = 'rg_partner_' + randomBytes(32).toString('hex');
    const hash = hashPartnerKey(secret);
    const prefix = secret.slice(0, 18);
    return this.prisma.$transaction(async tx => {
      await requireMasterDataAdmin(tx, actor);
      const [key] = await tx.$queryRaw<KeyRow[]>`INSERT INTO public.partner_api_key (name, prefix, secret_hash, expires_at) VALUES (${dto.name.trim()}, ${prefix}, ${hash}, ${expires}) RETURNING id, name, prefix, expires_at AS "expiresAt", created_at AS "createdAt"`;
      await auditMasterData(tx, actor, 'PARTNER_API_KEY', key.id, 'CREATE', null, { id: key.id, name: key.name, prefix, expiresAt: expires, scope: 'catalog:read' });
      return { ...key, scope: 'catalog:read', secret };
    });
  }
  async revoke(actor: string, id: string) {
    return this.prisma.$transaction(async tx => {
      await requireMasterDataAdmin(tx, actor);
      const rows = await tx.$queryRaw<KeyRow[]>`UPDATE public.partner_api_key SET revoked_at = now() WHERE id = ${id}::uuid AND revoked_at IS NULL RETURNING id, name, prefix`;
      if (rows[0]) await auditMasterData(tx, actor, 'PARTNER_API_KEY', id, 'REVOKE', null, rows[0]);
      return { id, revoked: true };
    });
  }
  async authenticate(secret: unknown) {
    if (typeof secret !== 'string' || !/^rg_partner_[a-f0-9]{64}$/.test(secret)) throw new UnauthorizedException('Invalid partner API key');
    const hash = hashPartnerKey(secret);
    // Serialize quota consumption in PostgreSQL across all application instances.
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`UPDATE public.partner_api_key SET
      window_count = CASE WHEN window_started_at <= now() - interval '1 minute' THEN 1 ELSE window_count + 1 END,
      window_started_at = CASE WHEN window_started_at <= now() - interval '1 minute' THEN now() ELSE window_started_at END,
      last_used_at = now(), request_count = request_count + 1
      WHERE secret_hash = ${hash} AND revoked_at IS NULL AND expires_at > now()
        AND (window_started_at <= now() - interval '1 minute' OR window_count < 60) RETURNING id`;
    if (rows.length) return;
    const valid = await this.prisma.$queryRaw<{ id: string }[]>`SELECT id FROM public.partner_api_key WHERE secret_hash = ${hash} AND revoked_at IS NULL AND expires_at > now()`;
    if (valid.length) throw new HttpException('Partner request limit exceeded. Retry after one minute.', 429);
    throw new UnauthorizedException('Invalid partner API key');
  }
  async packages(pageValue = '1') {
    const page = Number(pageValue);
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000) throw new BadRequestException('Invalid page');
    const items = await this.prisma.tourPackage.findMany({ where: { packageStatus: PackageStatus.ACTIVE }, orderBy: { id: 'asc' }, skip: (page - 1) * 20, take: 21, select: { id: true, packageName: true, description: true, estimatedDurationMinutes: true } });
    return { items: items.slice(0, 20), page, hasMore: items.length > 20 };
  }
  async package(id: string) {
    const item = await this.prisma.tourPackage.findFirst({ where: { id, packageStatus: PackageStatus.ACTIVE }, select: { id: true, packageName: true, description: true, estimatedDurationMinutes: true, stops: { orderBy: { sequenceNumber: 'asc' }, select: { sequenceNumber: true, locationName: true, activity: true, defaultStopMinutes: true } } } });
    if (!item) throw new HttpException('Package not found', 404);
    return item;
  }
  vehicles() { return this.prisma.vehicleType.findMany({ where: { isActive: true }, orderBy: { id: 'asc' }, select: { id: true, vehicleType: true } }); }
  async policy() {
    const policy = advancePolicyContract(await readAdvancePolicy(this.prisma));
    return { minimumAdvanceDays: policy.minimumAdvanceDays, timezone: policy.timezone, earliestDepartureDate: policy.earliestDepartureDate, serverDate: policy.serverDate };
  }
}
