import { Customer, DebtRecord, GovernorateConfig, normalizeGovName } from '../types';

function toLatinDigits(val: unknown): string {
  return String(val ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .trim();
}

function normalizeMatchArabic(val?: string): string {
  return String(val ?? '')
    .trim()
    .replace(/[\u064B-\u065F\u0670]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function normalizeCode(val?: string): string {
  return toLatinDigits(val).replace(/\s+/g, '').toLowerCase();
}

export function doesDebtBelongToCustomer(
  debt: DebtRecord,
  customer: Customer,
  governorates?: GovernorateConfig[]
): boolean {
  if (debt.status === 'paid' || (Number(debt.amount) || 0) <= 0) return false;

  const custGov = normalizeGovName(customer.zone, governorates);
  const debtGov = normalizeGovName(debt.governorate, governorates);
  if (custGov && debtGov && custGov !== debtGov) return false;

  if (debt.customerId && debt.customerId === customer.id) return true;

  const debtCode = normalizeCode(debt.customerCode);
  const custCode = normalizeCode(customer.customerCode);
  if (debtCode && custCode) {
    if (debtCode === custCode) return true;
    const dTrim = debtCode.replace(/^0+/, '');
    const cTrim = custCode.replace(/^0+/, '');
    if (dTrim && cTrim && dTrim === cTrim) return true;
  }

  const debtName = normalizeMatchArabic(debt.customerName);
  if (debtName) {
    const shopKey = normalizeMatchArabic(customer.shopName);
    const ownerKey = normalizeMatchArabic(customer.name);
    if ((shopKey && debtName === shopKey) || (ownerKey && debtName === ownerKey)) {
      return true;
    }
  }

  return false;
}

/**
 * Computes the total unpaid remaining debt for a customer by combining
 * customer.balance (invoice ledger) and open/partial DebtRecord entries
 * without double-counting invoice-sourced debts.
 */
export function getCustomerRemainingDebt(
  customer: Customer,
  debts: DebtRecord[] = [],
  governorates?: GovernorateConfig[]
): number {
  const baseBalance = Math.max(0, Number(customer.balance) || 0);
  if (!debts || debts.length === 0) return baseBalance;

  let externalDebtSum = 0;
  let invoiceDebtSum = 0;

  for (const d of debts) {
    if (!doesDebtBelongToCustomer(d, customer, governorates)) continue;
    const amt = Math.max(0, Number(d.amount) || 0);
    if (d.source === 'invoice') {
      invoiceDebtSum += amt;
    } else {
      externalDebtSum += amt;
    }
  }

  const effectiveInvoiceDebt = Math.max(baseBalance, invoiceDebtSum);
  return Math.round(effectiveInvoiceDebt + externalDebtSum);
}
