import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../src/generated/prisma/client.js';
import { PartnerService, hashPartnerKey } from '../../src/partner/partner.service.js';

const connectionString = process.env.ROAMIGO_TEST_DATABASE_URL;
if (!connectionString || process.env.ROAMIGO_ALLOW_DATABASE_TESTS !== 'yes') throw Error('Use the dedicated database test environment');
const target = new URL(connectionString);
if (!['localhost','127.0.0.1','[::1]'].includes(target.hostname) || !/^\/[a-zA-Z0-9_]+_test$/.test(target.pathname)) throw Error('Use a local disposable database ending in _test');
const prisma = new PrismaClient({adapter:new PrismaPg({connectionString})});
const service = new PartnerService(prisma as never);
const id = randomUUID();
const secret = 'rg_partner_'+randomBytes(32).toString('hex');
describe('Partner key PostgreSQL quota and lifecycle',()=>{
  beforeAll(async()=>{
    await prisma.$executeRaw`INSERT INTO public.partner_api_key (id,name,prefix,secret_hash,expires_at) VALUES (${id}::uuid,'Synthetic concurrency test',${secret.slice(0,18)},${hashPartnerKey(secret)},now()+interval '1 day')`;
  });
  afterAll(async()=>{await prisma.$executeRaw`DELETE FROM public.partner_api_key WHERE id=${id}::uuid`;await prisma.$disconnect();});
  it('allows exactly 60 concurrent requests, resets the window and rejects revoked or expired keys',async()=>{
    const results=await Promise.allSettled(Array.from({length:65},()=>service.authenticate(secret)));
    expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(60);
    expect(results.filter(r=>r.status==='rejected')).toHaveLength(5);
    await prisma.$executeRaw`UPDATE public.partner_api_key SET window_started_at=now()-interval '2 minutes' WHERE id=${id}::uuid`;
    await expect(service.authenticate(secret)).resolves.toBeUndefined();
    await prisma.$executeRaw`UPDATE public.partner_api_key SET revoked_at=now() WHERE id=${id}::uuid`;
    await expect(service.authenticate(secret)).rejects.toMatchObject({status:401});
    await prisma.$executeRaw`UPDATE public.partner_api_key SET revoked_at=NULL,expires_at=now()-interval '1 minute' WHERE id=${id}::uuid`;
    await expect(service.authenticate(secret)).rejects.toMatchObject({status:401});
  });
});
