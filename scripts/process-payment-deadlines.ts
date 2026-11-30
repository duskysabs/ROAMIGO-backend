import 'dotenv/config';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AssignmentsService } from '../src/assignments/assignments.service.js';
import { PaymongoService } from '../src/payments/paymongo.service.js';
import { PaymentDeadlinesService } from '../src/payments/payment-deadlines.service.js';

const args = process.argv.slice(2);
if (new Set(args.map(arg => arg.split('=')[0])).size !== args.length || args.some(arg => arg !== '--execute' && !arg.startsWith('--limit=') && !arg.startsWith('--cursor='))) throw new Error('Use --execute, --limit=1..100 and optional --cursor=UUID');
const limit = Number(args.find(arg => arg.startsWith('--limit='))?.slice(8) ?? '20');
const cursor = args.find(arg => arg.startsWith('--cursor='))?.slice(9);
const prisma = new PrismaService();
const worker = new PaymentDeadlinesService(prisma, new PaymongoService(prisma, new AssignmentsService(prisma)));
try {
  const result = await worker.process(limit, args.includes('--execute'), cursor);
  console.log(JSON.stringify(result));
  if (result.errors) process.exitCode = 1;
} finally { await prisma.$disconnect(); }
