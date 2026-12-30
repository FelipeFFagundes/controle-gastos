import { addMonths, dayOf, monthOf } from './months.js';

// Regra única para decidir em qual mês (fatura / competência) um lançamento entra.
//
// 1. Ponto de partida: mês da data do lançamento.
// 2. Cartão com dia de fechamento: compras a partir do fechamento vão para a fatura seguinte.
//    Se o banco informou a fatura (billDue = vencimento dela), vale a do banco: o fechamento real
//    muda de mês para mês. O mês do app é o do fechamento, que vem antes do vencimento
//    (fecha 29/12, vence 07/01 -> dezembro).
// 3. Deslocamento manual da conta (monthOffset: -1, 0, +1) é somado no final.
export function billingMonth(account, date, billDue = null) {
  let month = monthOf(date);
  if (account?.type === 'credit_card' && account.closingDay) {
    if (billDue) {
      month = dayOf(billDue) <= account.closingDay ? addMonths(monthOf(billDue), -1) : monthOf(billDue);
    } else if (dayOf(date) >= account.closingDay) {
      month = addMonths(month, 1);
    }
  }
  const offset = Number(account?.monthOffset) || 0;
  return offset ? addMonths(month, offset) : month;
}

export const BILLING_CYCLE_OFFSETS = {
  previous_month: -1,
  same_month: 0,
  next_month: 1
};

export function offsetToBillingCycle(offset) {
  if (offset === -1) return 'previous_month';
  if (offset === 1) return 'next_month';
  return 'same_month';
}
