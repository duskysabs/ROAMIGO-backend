import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../src/prisma/prisma.service.js';

describe('Database startup compatibility', () => {
  it('checks customer fields without applying migrations or writing records', async () => {
    const client = { $queryRaw: vi.fn().mockResolvedValue([]), $disconnect: vi.fn() };
    await PrismaService.prototype.assertReady.call(client as never);
    expect(client.$queryRaw).toHaveBeenCalledTimes(5);
    expect(client.$disconnect).not.toHaveBeenCalled();
  });
  it('reports an incompatible schema without exposing provider details', async () => {
    const client = { $queryRaw: vi.fn().mockRejectedValue(new Error('private database detail')), $disconnect: vi.fn() };
    await expect(PrismaService.prototype.assertReady.call(client as never)).rejects.toThrow('npm run db:migrate');
    expect(client.$disconnect).not.toHaveBeenCalled();
    expect(client.$queryRaw).toHaveBeenCalledOnce();
  });

  it('distinguishes an unreachable database from an incompatible schema', async () => {
    const client = { $queryRaw: vi.fn().mockRejectedValue({ code: 'P1001' }) };
    await expect(PrismaService.prototype.assertReady.call(client as never)).rejects.toThrow('Database is unreachable');
  });
});
