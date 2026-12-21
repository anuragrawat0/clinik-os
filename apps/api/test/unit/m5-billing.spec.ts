import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { HttpException } from '@nestjs/common';
import {
  balanceMinor,
  formatInr,
  invoiceTotals,
  MAX_INVOICE_ITEMS,
  MAX_QUANTITY,
  MAX_UNIT_PRICE_MINOR,
  minorToInput,
  overpaidMinor,
  parseInr,
} from '@clinik/shared';
import { describe, expect, it, vi } from 'vitest';
import { loadApiConfig, stripeConfigFields, stripeIsReal } from '../../src/core/config/config';
import { logApiStartupFailure } from '../../src/core/logging/startup-failure';
import {
  assertClaimTransition,
  assertInvoiceTransition,
  legalClaimTransitions,
  paymentState,
  type ClaimStatus,
  type InvoiceStatus,
} from '../../src/modules/billing/billing-rules';
import {
  FakePaymentsProvider,
  PaymentsUnavailable,
  signStripePayload,
  StripePaymentsProvider,
  verifyStripeEvent,
  type CheckoutInput,
} from '../../src/modules/billing/stripe';

function problem(run: () => unknown): { status: number; code: string } {
  try {
    run();
  } catch (error) {
    if (error instanceof HttpException)
      return {
        status: error.getStatus(),
        code: (error.getResponse() as { code: string }).code,
      };
    throw error;
  }
  throw new Error('expected a problem');
}

describe('invoice totals (D61)', () => {
  it('computes line = qty × price, subtotal = Σ lines, total = subtotal − discount', () => {
    expect(
      invoiceTotals(
        [
          { quantity: 2, unitPriceMinor: 50_000 },
          { quantity: 3, unitPriceMinor: 1_999 },
        ],
        10_000,
      ),
    ).toEqual({
      lines: [100_000, 5_997],
      subtotalMinor: 105_997,
      discountMinor: 10_000,
      totalMinor: 95_997,
    });
  });

  it('handles empty invoices, zero prices, a discount equal to the subtotal and the limits', () => {
    expect(invoiceTotals([], 0)).toEqual({
      lines: [],
      subtotalMinor: 0,
      discountMinor: 0,
      totalMinor: 0,
    });
    expect(invoiceTotals([{ quantity: 1, unitPriceMinor: 0 }], 0)).toMatchObject({ totalMinor: 0 });
    expect(invoiceTotals([{ quantity: 1, unitPriceMinor: 500 }], 500)).toMatchObject({
      totalMinor: 0,
    });
    const max = Array.from({ length: MAX_INVOICE_ITEMS }, () => ({
      quantity: MAX_QUANTITY,
      unitPriceMinor: MAX_UNIT_PRICE_MINOR,
    }));
    const totals = invoiceTotals(max, 0);
    expect(totals).toMatchObject({ subtotalMinor: 1e14 });
    expect(Number.isSafeInteger((totals as { subtotalMinor: number }).subtotalMinor)).toBe(true);
  });

  it('refuses a discount above the subtotal and every non-integer or out-of-range value', () => {
    expect(invoiceTotals([{ quantity: 1, unitPriceMinor: 100 }], 101)).toBe(
      'DISCOUNT_EXCEEDS_SUBTOTAL',
    );
    expect(invoiceTotals([], 1)).toBe('DISCOUNT_EXCEEDS_SUBTOTAL');
    for (const [items, discount] of [
      [[{ quantity: 1, unitPriceMinor: 10.5 }], 0],
      [[{ quantity: 0, unitPriceMinor: 10 }], 0],
      [[{ quantity: 1.5, unitPriceMinor: 10 }], 0],
      [[{ quantity: MAX_QUANTITY + 1, unitPriceMinor: 10 }], 0],
      [[{ quantity: 1, unitPriceMinor: -1 }], 0],
      [[{ quantity: 1, unitPriceMinor: MAX_UNIT_PRICE_MINOR + 1 }], 0],
      [[{ quantity: 1, unitPriceMinor: 10 }], -1],
      [[{ quantity: 1, unitPriceMinor: 10 }], 0.5],
      [[{ quantity: 1, unitPriceMinor: Number.NaN }], 0],
      [
        Array.from({ length: MAX_INVOICE_ITEMS + 1 }, () => ({ quantity: 1, unitPriceMinor: 1 })),
        0,
      ],
    ] as const)
      expect(invoiceTotals(items, discount)).toBe('INVALID_AMOUNT');
  });

  it('derives balance and overpayment without going negative', () => {
    expect(balanceMinor({ totalMinor: 1000, amountPaidMinor: 400 })).toBe(600);
    expect(balanceMinor({ totalMinor: 1000, amountPaidMinor: 1200 })).toBe(0);
    expect(overpaidMinor({ totalMinor: 1000, amountPaidMinor: 1200 })).toBe(200);
    expect(overpaidMinor({ totalMinor: 1000, amountPaidMinor: 400 })).toBe(0);
  });
});

describe('INR formatting and parsing', () => {
  it('formats paise with Indian grouping and never uses floats', () => {
    expect(formatInr(123_450)).toBe('₹1,234.50');
    expect(formatInr(0)).toBe('₹0.00');
    expect(formatInr(5)).toBe('₹0.05');
    expect(formatInr(1_234_567_890)).toBe('₹1,23,45,678.90');
    expect(formatInr(1e14)).toBe('₹10,00,00,00,00,000.00');
    expect(formatInr(-150)).toBe('−₹1.50');
    expect(formatInr(0.1 + 0.2)).toBe('—');
  });

  it('parses typed rupees into paise and rejects anything else', () => {
    expect(parseInr('1234')).toBe(123_400);
    expect(parseInr('1,234.5')).toBe(123_450);
    expect(parseInr('₹ 1234.05')).toBe(123_405);
    expect(parseInr('0.1')).toBe(10);
    expect(parseInr('100', 9_999)).toBeNull();
    for (const bad of ['', '-1', '1.234', 'abc', '1e3', '12.3.4', ' . '])
      expect(parseInr(bad)).toBeNull();
    expect(minorToInput(123_450)).toBe('1234.50');
    expect(minorToInput(5)).toBe('0.05');
  });
});

describe('invoice payment rules', () => {
  const issued = { status: 'issued' as InvoiceStatus, totalMinor: 1000, amountPaidMinor: 0 };

  it('moves issued → partially_paid → paid and flags overpayment', () => {
    expect(paymentState(issued, 400)).toEqual({
      status: 'partially_paid',
      amountPaidMinor: 400,
      overpaidMinor: 0,
    });
    expect(
      paymentState({ ...issued, status: 'partially_paid', amountPaidMinor: 400 }, 600),
    ).toEqual({ status: 'paid', amountPaidMinor: 1000, overpaidMinor: 0 });
    expect(paymentState(issued, 1500)).toEqual({
      status: 'paid',
      amountPaidMinor: 1500,
      overpaidMinor: 500,
    });
  });

  it('refuses non-positive or fractional amounts and unpayable invoices', () => {
    for (const amount of [0, -1, 1.5, Number.NaN])
      expect(problem(() => paymentState(issued, amount))).toEqual({
        status: 422,
        code: 'INVALID_AMOUNT',
      });
    for (const status of ['draft', 'void', 'paid'] as const)
      expect(problem(() => paymentState({ ...issued, status }, 100))).toEqual({
        status: 409,
        code: 'INVOICE_NOT_PAYABLE',
      });
    // A provider-confirmed payment on an already paid invoice is recorded as an overpayment.
    expect(
      paymentState({ ...issued, status: 'paid', amountPaidMinor: 1000 }, 100, {
        providerConfirmed: true,
      }),
    ).toEqual({ status: 'paid', amountPaidMinor: 1100, overpaidMinor: 100 });
  });

  it('refuses a payment that would overflow amount_paid (the UPDATE guard is in m5-billing.e2e)', () => {
    expect(
      problem(() => paymentState({ ...issued, amountPaidMinor: Number.MAX_SAFE_INTEGER }, 1)),
    ).toEqual({ status: 422, code: 'INVALID_AMOUNT' });
  });
});

describe('invoice and claim transitions', () => {
  const statuses: InvoiceStatus[] = ['draft', 'issued', 'partially_paid', 'paid', 'void'];

  it('allows only draft → issued and issued (nothing paid) → void', () => {
    const outcome = (status: InvoiceStatus, target: 'issued' | 'void', paid = 0) => {
      try {
        assertInvoiceTransition({ status, amountPaidMinor: paid }, target);
        return 'ok';
      } catch (error) {
        return (error as HttpException).getResponse() as { code: string };
      }
    };
    expect(statuses.map((status) => outcome(status, 'issued'))).toEqual([
      'ok',
      { code: 'INVALID_TRANSITION' },
      { code: 'INVALID_TRANSITION' },
      { code: 'INVALID_TRANSITION' },
      { code: 'INVALID_TRANSITION' },
    ]);
    expect(statuses.map((status) => outcome(status, 'void'))).toEqual([
      { code: 'INVALID_TRANSITION' },
      'ok',
      { code: 'INVOICE_HAS_PAYMENTS' },
      { code: 'INVOICE_HAS_PAYMENTS' },
      { code: 'INVALID_TRANSITION' },
    ]);
    expect(outcome('issued', 'void', 1)).toEqual({ code: 'INVOICE_HAS_PAYMENTS' });
  });

  it('checks every claim transition against the map', () => {
    const all = Object.keys(legalClaimTransitions) as ClaimStatus[];
    expect(legalClaimTransitions).toEqual({
      draft: ['submitted'],
      submitted: ['in_review', 'approved', 'partially_approved', 'rejected'],
      in_review: ['approved', 'partially_approved', 'rejected'],
      approved: ['paid'],
      partially_approved: ['paid'],
      rejected: [],
      paid: [],
    });
    for (const from of all)
      for (const to of all) {
        const legal = legalClaimTransitions[from].includes(to);
        if (legal) expect(() => assertClaimTransition(from, to)).not.toThrow();
        else
          expect(problem(() => assertClaimTransition(from, to))).toEqual({
            status: 409,
            code: 'INVALID_TRANSITION',
          });
      }
  });
});

describe('Stripe startup guard', () => {
  const base = { DATABASE_URL: 'postgresql://clinic_app:local@127.0.0.1/clinik_test' };
  const daily = { DAILY_API_KEY: 'daily-fixture', DAILY_DOMAIN: 'fixture.daily.co' };
  const keys = { STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_fixture' };

  it('accepts test keys only and requires the webhook secret for the real client', () => {
    expect(
      loadApiConfig({ ...base, ...daily, ...keys, NODE_ENV: 'production' }).STRIPE_SECRET_KEY,
    ).toBe('sk_test_fixture');
    expect(() =>
      loadApiConfig({
        ...base,
        ...daily,
        ...keys,
        NODE_ENV: 'production',
        STRIPE_SECRET_KEY: 'sk_live_fixture',
      }),
    ).toThrow('STRIPE_SECRET_KEY');
    expect(() => loadApiConfig({ ...base, ...keys, STRIPE_SECRET_KEY: 'rk_test_fixture' })).toThrow(
      'STRIPE_SECRET_KEY',
    );
    expect(() => loadApiConfig({ ...base, STRIPE_SECRET_KEY: 'sk_test_fixture' })).toThrow(
      'STRIPE_WEBHOOK_SECRET',
    );
    expect(() =>
      loadApiConfig({ ...base, ...keys, STRIPE_WEBHOOK_SECRET: 'not-a-secret' }),
    ).toThrow('STRIPE_WEBHOOK_SECRET');
    expect(() =>
      loadApiConfig({ ...base, ...keys, STRIPE_PUBLISHABLE_KEY: 'pk_live_fixture' }),
    ).toThrow('STRIPE_PUBLISHABLE_KEY');
    expect(() => loadApiConfig({ ...base, ...daily, NODE_ENV: 'production' })).toThrow(
      'STRIPE_SECRET_KEY',
    );
    expect(() => loadApiConfig({ ...base, STRIPE_MODE: 'real' })).toThrow('STRIPE_SECRET_KEY');
  });

  it('allows the fake in development and test only and drops a stale key there', () => {
    for (const NODE_ENV of ['development', 'test']) {
      const config = loadApiConfig({ ...base, NODE_ENV });
      expect(stripeIsReal(config)).toBe(false);
      const fake = loadApiConfig({ ...base, ...keys, NODE_ENV, STRIPE_MODE: 'fake' });
      expect(fake.STRIPE_SECRET_KEY).toBeUndefined();
      expect(stripeIsReal(fake)).toBe(false);
    }
    expect(() =>
      loadApiConfig({ ...base, ...daily, ...keys, NODE_ENV: 'production', STRIPE_MODE: 'fake' }),
    ).toThrow('STRIPE_MODE');
  });

  it('treats empty Compose values as unset and loads the host template in fake mode', () => {
    const empty = Object.fromEntries(stripeConfigFields.map((field) => [field, '']));
    const config = loadApiConfig({ ...base, ...empty, NODE_ENV: 'development' });
    expect(stripeIsReal(config)).toBe(false);
    expect(config.STRIPE_SUCCESS_URL).toBeUndefined();
    expect(config.STRIPE_CANCEL_URL).toBeUndefined();
    expect(config.STRIPE_WEBHOOK_SECRET).toBeUndefined();
    const template = parseEnv(
      readFileSync(new URL('../../../../.env.host.example', import.meta.url), 'utf8'),
    );
    for (const field of stripeConfigFields) expect(field in template).toBe(true);
    expect(template.STRIPE_MODE).toBe('fake');
    expect(stripeIsReal(loadApiConfig({ ...template, NODE_ENV: 'development' }))).toBe(false);
  });

  it('refuses return URLs with credentials, fragments or other schemes', () => {
    for (const url of [
      'javascript:alert(1)',
      'https://user:pass@example.test/paid',
      'https://example.test/paid#x',
    ])
      expect(() => loadApiConfig({ ...base, STRIPE_SUCCESS_URL: url })).toThrow(
        'STRIPE_SUCCESS_URL',
      );
  });

  it('names the return URL field in the startup log when the value is not a URL', () => {
    for (const field of ['STRIPE_SUCCESS_URL', 'STRIPE_CANCEL_URL'])
      for (const value of [' ', 'not a private url']) {
        const fatal = vi.fn();
        try {
          loadApiConfig({ ...base, [field]: value });
        } catch (error) {
          logApiStartupFailure({ fatal }, 'config.load', error);
        }
        expect(fatal.mock.calls).toEqual([
          [
            {
              step: 'config.load',
              errorClass: 'ZodError',
              code: null,
              systemCode: null,
              configFields: [field],
            },
            'API startup failed',
          ],
        ]);
      }
  });

  it('logs the field names only, never the values', () => {
    const fatal = vi.fn();
    try {
      loadApiConfig({
        ...base,
        ...daily,
        NODE_ENV: 'production',
        STRIPE_SECRET_KEY: 'sk_live_private',
        STRIPE_WEBHOOK_SECRET: 'whsec_private',
      });
    } catch (error) {
      logApiStartupFailure({ fatal }, 'config.load', error);
    }
    expect(fatal.mock.calls).toEqual([
      [
        {
          step: 'config.load',
          errorClass: 'ZodError',
          code: null,
          systemCode: null,
          configFields: ['STRIPE_SECRET_KEY'],
        },
        'API startup failed',
      ],
    ]);
    expect(JSON.stringify(fatal.mock.calls)).not.toMatch(/private|sk_live|whsec_/);
  });
});

describe('payments provider', () => {
  const input: CheckoutInput = {
    organizationId: '10000000-0000-0000-0000-000000000001',
    invoiceId: '10000000-0000-0000-0000-000000000002',
    paymentId: '10000000-0000-0000-0000-000000000003',
    invoiceNumber: 'INV-000001',
    amountMinor: 123_450,
    successUrl: 'http://127.0.0.1:3000/portal/invoices/x/paid',
    cancelUrl: 'http://127.0.0.1:3000/portal/invoices',
    idempotencyKey: 'checkout-fixture',
  };

  it('fake replays a key with the same parameters and refuses it with others', async () => {
    const fake = new FakePaymentsProvider();
    const first = await fake.createCheckoutSession(input);
    expect(first.id).toMatch(/^cs_test_fake_[0-9a-f]{24}$/);
    expect(first.url).toBe(input.successUrl);
    expect(await fake.createCheckoutSession(input)).toEqual(first);
    await expect(fake.createCheckoutSession({ ...input, amountMinor: 1 })).rejects.toBeInstanceOf(
      PaymentsUnavailable,
    );
    expect(fake.sessionFor(input.paymentId)).toEqual(first);
  });

  it('real client sends identifiers and the amount only, with the idempotency key', async () => {
    const create = vi.fn().mockResolvedValue({
      id: 'cs_test_1',
      url: 'https://checkout.stripe.test/c/1',
      amount_total: input.amountMinor,
      currency: 'inr',
    });
    const client = { checkout: { sessions: { create } } } as never;
    const provider = new StripePaymentsProvider('sk_test_fixture', client);
    expect(await provider.createCheckoutSession(input)).toEqual({
      id: 'cs_test_1',
      url: 'https://checkout.stripe.test/c/1',
    });
    const [params, options] = create.mock.calls[0]!;
    expect(options).toEqual({ idempotencyKey: 'checkout-fixture' });
    expect(params).toMatchObject({
      mode: 'payment',
      allowed_payment_method_types: ['card'],
      client_reference_id: input.paymentId,
      metadata: {
        organization_id: input.organizationId,
        invoice_id: input.invoiceId,
        payment_id: input.paymentId,
      },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: 'inr',
            unit_amount: 123_450,
            product_data: { name: 'Invoice INV-000001' },
          },
        },
      ],
    });
    expect(params).not.toHaveProperty('customer_email');
  });

  it('real client maps provider errors and mismatched sessions to PaymentsUnavailable', async () => {
    const failing = {
      checkout: {
        sessions: {
          create: vi
            .fn()
            .mockRejectedValueOnce(
              Object.assign(new Error('sk_test_secret leaked?'), {
                type: 'StripeAuthenticationError',
                statusCode: 401,
              }),
            )
            .mockResolvedValueOnce({
              id: 'cs',
              url: 'https://x',
              amount_total: 1,
              currency: 'inr',
            }),
        },
      },
    } as never;
    const provider = new StripePaymentsProvider('sk_test_fixture', failing);
    await expect(provider.createCheckoutSession(input)).rejects.toBeInstanceOf(PaymentsUnavailable);
    await expect(provider.createCheckoutSession(input)).rejects.toBeInstanceOf(PaymentsUnavailable);
  });

  it('real client reads and expires sessions, and reports a payment that won the race', async () => {
    const failure = (type: string, code?: string) =>
      Object.assign(new Error('private provider text'), { type, code, statusCode: 400 });
    const retrieve = vi.fn();
    const expire = vi.fn();
    const provider = new StripePaymentsProvider('sk_test_fixture', {
      checkout: { sessions: { retrieve, expire } },
    } as never);
    const unavailable = (run: Promise<unknown>) =>
      expect(run).rejects.toBeInstanceOf(PaymentsUnavailable);
    const url = 'https://checkout.stripe.com/c/pay/cs_test_1';
    retrieve.mockResolvedValueOnce({ status: 'open', url });
    expect(await provider.checkoutSession('cs_test_1')).toEqual({ status: 'open', url });
    for (const status of ['complete', 'expired']) {
      retrieve.mockResolvedValueOnce({ status, url: null });
      expect(await provider.checkoutSession('cs_test_1')).toEqual({ status });
    }
    retrieve.mockRejectedValueOnce(failure('StripeInvalidRequestError', 'resource_missing'));
    expect(await provider.checkoutSession('cs_test_1')).toEqual({ status: 'expired' });
    for (const bad of [failure('StripeConnectionError'), failure('StripeInvalidRequestError')]) {
      retrieve.mockRejectedValueOnce(bad);
      await unavailable(provider.checkoutSession('cs_test_1'));
    }

    expire.mockResolvedValueOnce({ status: 'expired' });
    expect(await provider.expireCheckoutSession('cs_test_1')).toEqual({ status: 'expired' });
    // Stripe refuses: the customer paid between our read and the expiry.
    expire.mockRejectedValueOnce(failure('StripeInvalidRequestError'));
    retrieve.mockResolvedValueOnce({ status: 'complete', url: null });
    expect(await provider.expireCheckoutSession('cs_test_1')).toEqual({ status: 'complete' });
    // An open session is never reported as expired.
    expire.mockRejectedValueOnce(failure('StripeInvalidRequestError'));
    retrieve.mockResolvedValueOnce({ status: 'open', url });
    await unavailable(provider.expireCheckoutSession('cs_test_1'));
    expire.mockRejectedValueOnce(failure('StripeConnectionError'));
    await unavailable(provider.expireCheckoutSession('cs_test_1'));
  });

  it('verifies locally signed payloads within five minutes and rejects tampering', () => {
    const secret = 'whsec_unit_fixture';
    const payload = JSON.stringify({ id: 'evt_1', object: 'event', type: 'ping' });
    const now = 1_900_000_000;
    const header = signStripePayload(payload, secret, now);
    expect(verifyStripeEvent(Buffer.from(payload), header, secret, now * 1000).id).toBe('evt_1');
    expect(verifyStripeEvent(Buffer.from(payload), header, secret, (now + 300) * 1000).id).toBe(
      'evt_1',
    );
    expect(() =>
      verifyStripeEvent(Buffer.from(payload), header, secret, (now + 301) * 1000),
    ).toThrow();
    expect(() =>
      verifyStripeEvent(Buffer.from(payload.replace('ping', 'pong')), header, secret, now * 1000),
    ).toThrow();
    expect(() =>
      verifyStripeEvent(Buffer.from(payload), header, 'whsec_other', now * 1000),
    ).toThrow();
    expect(() => verifyStripeEvent(Buffer.from(payload), '', secret, now * 1000)).toThrow();
  });
});
