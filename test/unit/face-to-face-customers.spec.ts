import { describe, expect, it, vi } from 'vitest';
import { BookingsService } from '../../src/bookings/bookings.service.js';
import { AccountStatus, UserRole } from '../../src/generated/prisma/enums.js';

function setup(driver = false) {
  const tx = { $queryRaw: vi.fn(), userProfile: {
    findUnique: vi.fn().mockResolvedValue({ role: UserRole.STAFF, accountStatus: AccountStatus.ACTIVE, staff: { employmentStatus: 'ACTIVE', driver: driver ? {} : null } }),
    findMany: vi.fn().mockResolvedValue([{ userId: 'customer', firstName: 'Synthetic', lastName: 'Customer', phoneNumber: null }]),
  } };
  const prisma = { $transaction: vi.fn((callback: (value: typeof tx) => unknown) => callback(tx)) };
  return { tx, service: new BookingsService(prisma as never, {} as never, {} as never, {} as never, {} as never) };
}
describe('Operator Customer lookup', () => {
  it('returns only identifying fields and bounds active Customer results', async () => {
    const { tx, service } = setup();
    expect(await service.searchFaceToFaceCustomers('staff', '  Synthetic  ')).toEqual([{ id: 'customer', name: 'Synthetic Customer', phone: null }]);
    expect(tx.userProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({ take: 20, where: expect.objectContaining({ role: UserRole.CUSTOMER, accountStatus: AccountStatus.ACTIVE }), select: { userId: true, firstName: true, lastName: true, phoneNumber: true } }));
  });
  it('denies a linked Driver before listing Customer records', async () => {
    const { tx, service } = setup(true);
    await expect(service.searchFaceToFaceCustomers('driver', 'Synthetic')).rejects.toMatchObject({ status: 403 });
    expect(tx.userProfile.findMany).not.toHaveBeenCalled();
  });
  it('rejects missing or excessive search terms before database access', async () => {
    const { tx, service } = setup();
    for (const query of ['', 'ab', 'a'.repeat(81)]) await expect(service.searchFaceToFaceCustomers('staff', query)).rejects.toMatchObject({ status: 400 });
    expect(tx.userProfile.findMany).not.toHaveBeenCalled();
  });
});
