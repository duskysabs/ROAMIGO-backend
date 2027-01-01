import { describe, expect, it, vi } from 'vitest';
import { UnauthorizedException } from '@nestjs/common';
import { PartnerService, hashPartnerKey } from '../../src/partner/partner.service.js';
import { PartnerKeyGuard } from '../../src/partner/partner.controller.js';

describe('Partner catalog boundary', () => {
  it('rejects missing, user bearer and malformed keys before querying data', async () => {
    const query = vi.fn();
    const service = new PartnerService({ $queryRaw: query } as never);
    for (const key of [undefined, [], 'Bearer session', 'rg_partner_short']) await expect(service.authenticate(key)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(query).not.toHaveBeenCalled();
  });
  it('uses a digest instead of the secret in the authentication query', async () => {
    const query = vi.fn().mockResolvedValue([{id:'key'}]);
    const service = new PartnerService({ $queryRaw: query } as never);
    const secret = 'rg_partner_' + 'a'.repeat(64);
    await service.authenticate(secret);
    expect(query.mock.calls[0].slice(1)).toEqual([hashPartnerKey(secret)]);
    expect(hashPartnerKey(secret)).toMatch(/^[a-f0-9]{64}$/);
  });
  it('rejects revoked, expired and unknown keys, and distinguishes quota exhaustion', async () => {
    const query = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const service = new PartnerService({ $queryRaw: query } as never);
    await expect(service.authenticate('rg_partner_'+'b'.repeat(64))).rejects.toBeInstanceOf(UnauthorizedException);
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([{id:'limited'}]);
    await expect(service.authenticate('rg_partner_'+'b'.repeat(64))).rejects.toMatchObject({status:429});
  });
  it('does not authorize catalog access until the key is verified', async () => {
    const authenticate = vi.fn().mockRejectedValue(new UnauthorizedException());
    const guard = new PartnerKeyGuard({authenticate} as never);
    await expect(guard.canActivate({switchToHttp:()=>({getRequest:()=>({headers:{'x-api-key':'bad'}})})} as never)).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('selects only published catalog fields and bounds pagination', async () => {
    const findMany = vi.fn().mockResolvedValue([]);
    const service = new PartnerService({ tourPackage: { findMany } } as never);
    await service.packages('2');
    const query = findMany.mock.calls[0][0];
    expect(query).toMatchObject({where:{packageStatus:'ACTIVE'},skip:20,take:21});
    expect(Object.keys(query.select).sort()).toEqual(['description','estimatedDurationMinutes','id','packageName']);
    for(const page of ['0','-1','1.5','10001','NaN']) await expect(service.packages(page)).rejects.toMatchObject({status:400});
  });
});
