// Opus M5 review probes for the web. Synthetic data only. Each `R5-…` id matches
// as-built/audits/2026-12-15-m5-review.md. Probes named "current behaviour" document a CONFIRMED
// finding and must be converted to the acceptance assertion in the report when the fix lands.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { formatInr, parseInr, rolePermissions, type RoleScope } from '@clinik/shared';
import { describe, expect, it } from 'vitest';
import { newIdempotencyKey } from '@/features/billing/billing-data';
import { safeCheckoutUrl } from '@/features/billing/portal-billing';
import { hasPermission } from '@/features/m1/permissions';

const src = resolve(process.cwd(), 'src');
const walk = (directory: string): string[] =>
  readdirSync(directory).flatMap((name) => {
    const path = join(directory, name);
    return statSync(path).isDirectory() ? walk(path) : /\.tsx?$/.test(name) ? [path] : [];
  });
const billingFiles = [
  ...walk(join(src, 'features/billing')),
  ...walk(join(src, 'app/portal/invoices')),
  ...walk(join(src, 'app/(workspace)/o/[orgSlug]/billing')),
];

describe('Opus M5 review: web', () => {
  it('R5-UI1 the checkout redirect allowlist holds against host, port, scheme and path tricks', () => {
    const here = 'http://127.0.0.1:3000';
    for (const bad of [
      'https://checkout.stripe.com@evil.example/',
      'https://evil.example/#https://checkout.stripe.com/',
      'https://evil.example/?next=https://checkout.stripe.com/',
      'https://checkout-stripe.com/',
      'https://xcheckout.stripe.com/',
      '//evil.example/portal/invoices/x',
      `${here}/portal/invoices/../../admin`,
      `${here}/portal/invoices/%2e%2e/%2e%2e/admin`,
      `http://127.0.0.1:3001/portal/invoices/x/paid`,
      `https://127.0.0.1:3000/portal/invoices/x/paid`,
      'data:text/html,<script>1</script>',
      'blob:https://checkout.stripe.com/1',
      ' javascript:alert(1)',
    ])
      expect(safeCheckoutUrl(bad, here), bad).toBeNull();
    // Accepted: Stripe's own host (any path or port) and our return path.
    expect(safeCheckoutUrl('https://CHECKOUT.stripe.com/c/pay/cs_test_1', here)).toBe(
      'https://checkout.stripe.com/c/pay/cs_test_1',
    );
    expect(safeCheckoutUrl(`${here}/portal/invoices/x/paid?y=1`, here)).toBe(
      `${here}/portal/invoices/x/paid?y=1`,
    );
  });

  it('R5-UI2 money in the web is integer paise: no float parsing, and typed rupees parse exactly', () => {
    for (const path of billingFiles)
      expect(readFileSync(path, 'utf8'), path).not.toMatch(
        /parseFloat|toFixed\(|valueAsNumber|Math\.round|\/ ?100\b|\* ?100\b/,
      );
    const cases: Array<[string, number | null]> = [
      ['0.1', 10],
      ['0.29', 29],
      ['1.005', null],
      ['1e3', null],
      ['0x10', null],
      ['-1', null],
      ['１２３', null],
      ['١٢٣', null],
      ['12,34,567.89', 123_456_789],
      ['₹ 1,000', 100_000],
      ['999999999999.99', 99_999_999_999_999],
      ['1000000000000', null],
      ['', null],
      ['.5', null],
    ];
    for (const [input, minor] of cases) expect(parseInr(input), input).toBe(minor);
    expect(formatInr(10_000_000_000_000)).toBe('₹1,00,00,00,00,000.00');
    expect(formatInr(5)).toBe('₹0.05');
    expect(formatInr(0.5)).toBe('—');
  });

  it('R5-UI3 doctors see Services (read) but never the manage controls; patients see no billing nav', () => {
    const doctor: RoleScope[] = [{ role: 'doctor', branchId: '1' }];
    expect(hasPermission(doctor, 'service_code.read')).toBe(true);
    expect(hasPermission(doctor, 'service_code.manage')).toBe(false);
    expect(hasPermission(doctor, 'invoice.read')).toBe(false);
    expect(hasPermission(doctor, 'claims.access')).toBe(false);
    // RBAC_MATRIX §3.5: manage is OO and OA only.
    const managers = Object.entries(rolePermissions)
      .filter(([, grants]) => grants['service_code.manage'])
      .map(([role]) => role)
      .sort();
    expect(managers).toEqual(['org_admin', 'org_owner']);
    const page = readFileSync(join(src, 'features/billing/service-codes.tsx'), 'utf8');
    expect(page).toContain("hasPermission(roles, 'service_code.manage')");
  });

  it('R5-UI4 checkout keys are random per attempt and within the API key format', () => {
    const keys = new Set(Array.from({ length: 200 }, newIdempotencyKey));
    expect(keys.size).toBe(200);
    for (const key of keys) expect(key).toMatch(/^[\x21-\x7e]{8,128}$/);
  });

  it('R5-UI5 the return page asks a patient who paid not to pay again and promises no single charge', () => {
    const source = readFileSync(join(src, 'features/billing/portal-billing.tsx'), 'utf8');
    // R5-05 fixed: the old promise is gone.
    expect(source).toContain('If you have already paid, do not pay again.');
    expect(source).not.toContain('will not be charged twice');
    // The return page only reads the invoice; it never posts or marks anything paid.
    const returnPage = source.slice(source.indexOf('export function PortalPaymentReturn'));
    expect(returnPage).not.toMatch(/\.POST\(|\.PATCH\(|\.PUT\(|useMutation/);
  });
});
