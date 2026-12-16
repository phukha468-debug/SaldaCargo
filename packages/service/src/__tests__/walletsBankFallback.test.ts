/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { DEFAULT_ORGANIZATION_ID, DEFAULT_ORGANIZATION_SETTINGS } from '@saldacargo/shared';
import * as tbankModule from '../integrations/tbank';
import { getWalletsSummary, invalidateWalletsCache } from '../finance/wallets';
import { getIntegrationConfig } from '../organization/integrations';

const ORG_OTHER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function createMockSupabase(options: {
  integrationRow?: Record<string, unknown> | null;
  bankInRows?: Array<{ amount: string; trip_order_id?: string | null }>;
  onUpdate?: (table: string, payload: Record<string, unknown>) => void;
}) {
  return {
    from(table: string) {
      let toWallet: string | null = null;
      let fromWallet: string | null = null;

      const builder: any = {
        select() {
          return builder;
        },
        update(payload: Record<string, unknown>) {
          options.onUpdate?.(table, payload);
          return builder;
        },
        eq(col: string, val: any) {
          if (col === 'to_wallet_id') toWallet = val;
          if (col === 'from_wallet_id') fromWallet = val;
          return builder;
        },
        neq() {
          return builder;
        },
        in() {
          return builder;
        },
        gt() {
          return builder;
        },
        order() {
          return builder;
        },
        limit() {
          return builder;
        },
        async maybeSingle() {
          if (table === 'organization_integrations') {
            return { data: options.integrationRow ?? null, error: null };
          }
          return { data: null, error: null };
        },
        then(resolve: any) {
          if (
            table === 'transactions' &&
            toWallet === '10000000-0000-0000-0000-000000000001' &&
            !fromWallet
          ) {
            return resolve({ data: options.bankInRows ?? [], error: null });
          }
          return resolve({ data: [], error: null });
        },
      };
      return builder;
    },
  };
}

describe('Wallets bank balance resilience & T-Bank fallback', () => {
  const originalTBankToken = process.env.TBANK_API_TOKEN;
  const originalTBankAccount = process.env.TBANK_ACCOUNT_NUMBER;

  beforeEach(() => {
    invalidateWalletsCache();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (originalTBankToken === undefined) {
      delete process.env.TBANK_API_TOKEN;
    } else {
      process.env.TBANK_API_TOKEN = originalTBankToken;
    }
    if (originalTBankAccount === undefined) {
      delete process.env.TBANK_ACCOUNT_NUMBER;
    } else {
      process.env.TBANK_ACCOUNT_NUMBER = originalTBankAccount;
    }
  });

  it('uses persisted last_synced_balance instead of inflated ledger fallback when T-Bank API fails', async () => {
    vi.spyOn(tbankModule, 'syncTBankBalance').mockResolvedValue({
      success: false,
      error: 'TBank timeout',
    });

    process.env.TBANK_API_TOKEN = 'env-test-token';
    const supabase = createMockSupabase({
      integrationRow: {
        provider: 'tbank',
        is_enabled: true,
        config: {
          account_number: '40802810500001961654',
          last_synced_balance: 410539.11,
          last_synced_otb: 410539.11,
          last_synced_authorized: 0,
          last_synced_at: '2026-12-16T14:00:00.000Z',
        },
        encrypted_secrets: 'invalid-cipher-payload',
      },
      // Имитируем завышенный расчётный остаток 5.3 млн в журнале
      bankInRows: [{ amount: '5328242.65', trip_order_id: null }],
    });

    const summary = await getWalletsSummary(supabase as any, {
      forceRefresh: true,
      organizationId: DEFAULT_ORGANIZATION_ID,
      orgSettings: DEFAULT_ORGANIZATION_SETTINGS,
    });

    expect(summary.bank.api_synced).toBe(false);
    expect(summary.bank.balance).toBe('410539.11');
    expect(summary.bank.available).toBe('410539.11');
    expect(summary.bank.synced_at).toBe('2026-12-16T14:00:00.000Z');
  });

  it('persists last_synced_balance to organization_integrations.config after successful T-Bank sync', async () => {
    vi.spyOn(tbankModule, 'syncTBankBalance').mockResolvedValue({
      success: true,
      balance: 412000.5,
      otb: 412000.5,
      authorized: 0,
      accountNumber: '40802810500001961654',
    });

    const updates: Array<{ table: string; payload: Record<string, unknown> }> = [];
    process.env.TBANK_API_TOKEN = 'env-test-token';

    const supabase = createMockSupabase({
      integrationRow: {
        provider: 'tbank',
        is_enabled: true,
        config: { account_number: '40802810500001961654' },
        encrypted_secrets: 'invalid-cipher-payload',
      },
      onUpdate: (table, payload) => updates.push({ table, payload }),
    });

    const summary = await getWalletsSummary(supabase as any, {
      forceRefresh: true,
      organizationId: DEFAULT_ORGANIZATION_ID,
      orgSettings: DEFAULT_ORGANIZATION_SETTINGS,
    });

    expect(summary.bank.api_synced).toBe(true);
    expect(summary.bank.balance).toBe('412000.50');
    expect(updates.length).toBe(1);
    const firstUpdate = updates[0];
    expect(firstUpdate).toBeDefined();
    expect(firstUpdate?.table).toBe('organization_integrations');
    const savedConfig = firstUpdate?.payload.config as Record<string, unknown>;
    expect(savedConfig.last_synced_balance).toBe(412000.5);
    expect(savedConfig.last_synced_otb).toBe(412000.5);
    expect(typeof savedConfig.last_synced_at).toBe('string');
  });

  it('falls back to env token on decrypt failure ONLY for Tenant #1, keeping strict isolation for other orgs', async () => {
    process.env.TBANK_API_TOKEN = 'env-tenant1-token';
    process.env.TBANK_ACCOUNT_NUMBER = '40802810500001961654';

    const supabase = createMockSupabase({
      integrationRow: {
        provider: 'tbank',
        is_enabled: true,
        config: { last_synced_balance: 410539.11 },
        encrypted_secrets: 'corrupted-or-wrong-key',
      },
    });

    const tenant1 = await getIntegrationConfig(supabase as any, DEFAULT_ORGANIZATION_ID, 'tbank');
    expect(tenant1.isEnabled).toBe(true);
    expect(tenant1.source).toBe('env_fallback');
    expect(tenant1.credentials.token).toBe('env-tenant1-token');
    expect(tenant1.config.last_synced_balance).toBe(410539.11);

    const otherOrg = await getIntegrationConfig(supabase as any, ORG_OTHER, 'tbank');
    expect(otherOrg.isEnabled).toBe(false);
    expect(otherOrg.credentials.token).toBeUndefined();
  });
});
