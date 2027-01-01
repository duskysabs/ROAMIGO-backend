import 'dotenv/config';
import { Injectable, type OnModuleInit, type OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly skipStartupReadiness: boolean;

  constructor() {
    const connectionString = process.env.DATABASE_URL;

    if (!connectionString) {
      throw new Error('DATABASE_URL is not configured');
    }

    const adapter = new PrismaPg({ connectionString });
    super({ adapter });
    this.skipStartupReadiness =
      process.env.NODE_ENV === 'test' &&
      process.env.ROAMIGO_HTTP_TEST_MODE === 'true';
  }

  async onModuleInit() {
    if (this.skipStartupReadiness) return;

    try {
      await this.assertReady();
    } catch (error) {
      await this.$disconnect();
      throw error;
    }
  }

  async assertReady() {
    try {
      // Verify connectivity and fields used by customer reads and audited commands.
      await this.$queryRaw`SELECT payment_due_at, payment_policy_snapshot FROM public.booking LIMIT 0`;
      await this.$queryRaw`SELECT booking_command_attempt_id FROM public.booking_command_attempt LIMIT 0`;
      await this.$queryRaw`SELECT payment_policy_id FROM public.payment_policy LIMIT 0`;
      await this.$queryRaw`SELECT version, claimed_by_user_id FROM public.booking_review_claim LIMIT 0`;
      await this.$queryRaw`SELECT actor_source FROM public.payment_audit LIMIT 0`;
      await this.$queryRaw`SELECT turnaround_id, status, released_at FROM public.turnaround LIMIT 0`;
      await this.$queryRaw`SELECT minimum_fare, included_distance_km, included_minutes, rate_per_km, rate_per_hour, package_vehicle_surcharge FROM public.pricing_configuration LIMIT 0`;
      await this.$queryRaw`SELECT pricing_model_version, base_rate_used, pricing_breakdown FROM public.booking_quote LIMIT 0`;
      await this.$queryRaw`SELECT pricing_breakdown FROM public.pricing_calculation LIMIT 0`;
    } catch (error) {
      const code = typeof error === 'object' && error !== null && 'code' in error
        ? String(error.code)
        : undefined;
      if (code === 'P1001' || code === 'P1002' || code === 'P1017') {
        throw new Error('Database is unreachable. Verify DATABASE_URL and network access, then restart.');
      }
      throw new Error('Database schema is incompatible with this backend. Apply this branch migration chain with npm run db:migrate, then restart. No migrations are applied during startup.');
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
