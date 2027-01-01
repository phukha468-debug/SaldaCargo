'use client';

import { useEffect, useState } from 'react';
import type { OrganizationExpenseKeywordRules } from '@saldacargo/shared';

type RuleKey = keyof OrganizationExpenseKeywordRules;

const EXPENSE_RULE_ROWS: {
  key: RuleKey;
  icon: string;
  label: string;
  placeholder: string;
}[] = [
  { key: 'fuel', icon: '⛽', label: 'ГСМ и Топливо', placeholder: 'напр.: дерябин, опти-24, азс' },
  {
    key: 'parts_repair',
    icon: '🔧',
    label: 'Запчасти и ремонт',
    placeholder: 'напр.: ромашин, новиков, сто',
  },
  {
    key: 'payroll_linear',
    icon: '👷',
    label: 'ФОТ Линейный',
    placeholder: 'водители, грузчики, механики',
  },
  {
    key: 'payroll_office',
    icon: '👥',
    label: 'ФОТ Офиса',
    placeholder: 'директор, диспетчер, бухгалтер',
  },
  {
    key: 'loans_leasing',
    icon: '🏦',
    label: 'Кредиты / Лизинг',
    placeholder: 'напр.: европлан, балтийский лизинг',
  },
  {
    key: 'tax',
    icon: '📑',
    label: 'Налоги и взносы',
    placeholder: 'напр.: фнс, енс, фссп',
  },
  {
    key: 'advertising',
    icon: '📣',
    label: 'Реклама',
    placeholder: 'напр.: авито, директ',
  },
  {
    key: 'rent_office',
    icon: '🏢',
    label: 'Аренда, связь и IT',
    placeholder: 'напр.: мегафон, ростелеком',
  },
  {
    key: 'bank_commission',
    icon: '💳',
    label: 'Комиссии банка',
    placeholder: 'напр.: эквайринг, обслуживание',
  },
];

function parseKeywords(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

interface ExpenseKeywordRulesCardProps {
  initialRules?: Partial<OrganizationExpenseKeywordRules>;
  canEdit: boolean;
  onSaved: () => void;
  onToast: (type: 'ok' | 'err', text: string) => void;
}

export function ExpenseKeywordRulesCard({
  initialRules,
  canEdit,
  onSaved,
  onToast,
}: ExpenseKeywordRulesCardProps) {
  const [drafts, setDrafts] = useState<Record<RuleKey, string>>(() => {
    const init = {} as Record<RuleKey, string>;
    for (const row of EXPENSE_RULE_ROWS) {
      init[row.key] = (initialRules?.[row.key] ?? []).join(', ');
    }
    return init;
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const next = {} as Record<RuleKey, string>;
    for (const row of EXPENSE_RULE_ROWS) {
      next[row.key] = (initialRules?.[row.key] ?? []).join(', ');
    }
    setDrafts(next);
  }, [initialRules]);

  async function handleSave() {
    if (!canEdit) return;
    setSaving(true);
    try {
      const payload = {} as OrganizationExpenseKeywordRules;
      for (const row of EXPENSE_RULE_ROWS) {
        payload[row.key] = parseKeywords(drafts[row.key] ?? '');
      }

      const res = await fetch('/api/organization/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          settings: {
            finance: {
              expense_keyword_rules: payload,
            },
          },
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        onToast('err', json.error || 'Не удалось сохранить правила расходов');
        return;
      }
      onSaved();
      onToast('ok', 'Правила разнесения расходов сохранены');
    } catch {
      onToast('err', 'Ошибка сети при сохранении правил');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="bg-white border border-slate-200 rounded-2xl shadow-2xs overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-200 bg-slate-50/70">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 shrink-0">
            Правила разнесения расходов
          </h2>
          <span className="hidden sm:inline text-[11px] text-slate-400 truncate">
            Слова-подсказки через запятую (поставщики, ИНН, контрагенты)
          </span>
        </div>
        {canEdit && (
          <button
            type="button"
            disabled={saving}
            onClick={handleSave}
            className="px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-700 text-xs font-bold text-white disabled:opacity-50 shrink-0 cursor-pointer"
          >
            {saving ? 'Сохранение...' : 'Сохранить правила'}
          </button>
        )}
      </div>

      <div className="divide-y divide-slate-100">
        {EXPENSE_RULE_ROWS.map((row) => (
          <div key={row.key} className="flex items-center gap-3 px-4 py-1.5 hover:bg-slate-50/60">
            <span className="text-sm shrink-0 w-5 text-center" aria-hidden="true">
              {row.icon}
            </span>
            <label
              htmlFor={`expense-rule-${row.key}`}
              className="text-xs font-bold text-slate-700 w-36 sm:w-44 shrink-0 truncate"
            >
              {row.label}
            </label>
            <input
              id={`expense-rule-${row.key}`}
              type="text"
              disabled={!canEdit}
              value={drafts[row.key] ?? ''}
              onChange={(e) => setDrafts((prev) => ({ ...prev, [row.key]: e.target.value }))}
              placeholder={row.placeholder}
              className="flex-1 min-w-0 rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-800 placeholder:text-slate-400 focus:border-sky-400 focus:outline-none disabled:bg-slate-50"
            />
          </div>
        ))}
      </div>
    </div>
  );
}
