import 'dotenv/config';

function validReturnUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? '');
    return !url.username && !url.password && (url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)));
  } catch { return false; }
}

const methods = (process.env.PAYMONGO_TEST_PAYMENT_METHODS ?? 'card').split(',').map(method => method.trim());
const checks = {
  testSecretConfigured: Boolean(process.env.PAYMONGO_TEST_SECRET_KEY?.startsWith('sk_test_')),
  webhookSigningSecretConfigured: Boolean(process.env.PAYMONGO_TEST_WEBHOOK_SECRET?.trim()),
  successReturnUrlConfigured: validReturnUrl(process.env.PAYMONGO_TEST_SUCCESS_URL),
  cancelReturnUrlConfigured: validReturnUrl(process.env.PAYMONGO_TEST_CANCEL_URL),
  paymentMethodsValid: methods.length > 0 && methods.every(method => ['card', 'gcash', 'paymaya'].includes(method)) && new Set(methods).size === methods.length,
};
console.log(JSON.stringify(checks, null, 2));
console.log('This checks local settings only. It does not validate credentials with PayMongo or prove public webhook delivery.');
if (!Object.values(checks).every(Boolean)) process.exitCode = 1;
