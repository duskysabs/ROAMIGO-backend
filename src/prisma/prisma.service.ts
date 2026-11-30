import 'dotenv/config';
import { Injectable, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  constructor() {
    const connectionString = process.env.DATABASE_URL;

    if (!connectionString) {
      throw new Error('DATABASE_URL is not configured');
    }

    const adapter = new PrismaPg({ connectionString });
    super({ adapter });
  }

  async onModuleInit() {
    try {
      // Verify the fields used by customer reads and audited commands before listening.
      await this.$queryRaw`SELECT payment_due_at, payment_policy_snapshot FROM public.booking LIMIT 0`;
      await this.$queryRaw`SELECT booking_command_attempt_id FROM public.booking_command_attempt LIMIT 0`;
      await this.$queryRaw`SELECT payment_policy_id FROM public.payment_policy LIMIT 0`;
      await this.$queryRaw`SELECT version, claimed_by_user_id FROM public.booking_review_claim LIMIT 0`;
      await this.$queryRaw`SELECT actor_source FROM public.payment_audit LIMIT 0`;
    } catch {
      await this.$disconnect();
      throw new Error('Database schema is unavailable or incompatible with this backend. Verify DATABASE_URL, apply this branch migration chain with npm run db:migrate, then restart. No migrations are applied during startup.');
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}