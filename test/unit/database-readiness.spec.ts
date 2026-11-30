import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from '../../src/prisma/prisma.service.js';

describe('Database startup compatibility', () => {
  it('checks customer fields without applying migrations or writing records', async () => {
    const client = { $queryRaw: vi.fn().mockResolvedValue([]), $disconnect: vi.fn() };
    await PrismaService.prototype.onModuleInit.call(client as never);
    expect(client.$queryRaw).toHaveBeenCalledTimes(5);
    expect(client.$disconnect).not.toHaveBeenCalled();
  });
  it('fails before listening and closes the connection when schema is incompatible', async () => {
    const client = { $queryRaw: vi.fn().mockRejectedValue(new Error('private database detail')), $disconnect: vi.fn() };
    await expect(PrismaService.prototype.onModuleInit.call(client as never)).rejects.toThrow('npm run db:migrate');
    expect(client.$disconnect).toHaveBeenCalledOnce();
    expect(client.$queryRaw).toHaveBeenCalledOnce();
  });
});
