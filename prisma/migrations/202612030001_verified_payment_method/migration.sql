ALTER TABLE public.payment_audit DROP CONSTRAINT payment_audit_action_check;
ALTER TABLE public.payment_audit ADD CONSTRAINT payment_audit_action_check
  CHECK (action IN ('RECORDED', 'DECIDED', 'RECONCILED', 'CHECKOUT_EXPIRED', 'METHOD_VERIFIED'));
