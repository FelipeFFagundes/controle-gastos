import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMonths, addMonthsToDate, isValidDate } from './months.js';
import { billingMonth } from './billing.js';
import { buildInstallmentSeries, parseInstallmentFromDescription, stripInstallmentSuffix, summarizeInstallments } from './installments.js';
import { computeMonthSummary } from './summary.js';
import { classifyPluggyTransaction, mapPluggyCategory } from './pluggyMapping.js';
import { merchantKey } from './merchant.js';

test('addMonths atravessa a virada de ano', () => {
  assert.equal(addMonths('2026-11', 2), '2027-01');
  assert.equal(addMonths('2026-01', -1), '2025-12');
});

test('addMonthsToDate limita ao último dia do mês (sem pular para março)', () => {
  assert.equal(addMonthsToDate('2026-01-31', 1), '2026-02-28');
  assert.equal(addMonthsToDate('2028-01-31', 1), '2028-02-29');
  assert.equal(addMonthsToDate('2026-01-15', 1), '2026-02-15');
});

test('isValidDate rejeita datas impossíveis', () => {
  assert.equal(isValidDate('2026-02-30'), false);
  assert.equal(isValidDate('2026-02-28'), true);
});

test('billingMonth: compra no dia do fechamento vai para a fatura seguinte', () => {
  const card = { type: 'credit_card', closingDay: 28, monthOffset: 0 };
  assert.equal(billingMonth(card, '2026-09-27'), '2026-09');
  assert.equal(billingMonth(card, '2026-09-28'), '2026-10');
  assert.equal(billingMonth(card, '2026-12-30'), '2027-01');
});

test('billingMonth: offset é sempre aplicado, com ou sem fechamento', () => {
  const card = { type: 'credit_card', closingDay: 28, monthOffset: -1 };
  assert.equal(billingMonth(card, '2026-09-10'), '2026-08');
  assert.equal(billingMonth(card, '2026-09-29'), '2026-09');
});

test('billingMonth: a fatura informada pelo banco vence a regra do dia de fechamento', () => {
  const card = { type: 'credit_card', closingDay: 29 };
  // Vence 07/01, fecha no fim de dezembro: é a fatura de dezembro, mesmo com a parcela datada de 30/12.
  assert.equal(billingMonth(card, '2026-12-30', '2027-01-07'), '2026-12');
  assert.equal(billingMonth(card, '2026-11-26', '2027-01-07'), '2026-12');
  // Fecha dia 5 e vence dia 12 do mesmo mês.
  assert.equal(billingMonth({ type: 'credit_card', closingDay: 5 }, '2026-12-10', '2027-01-12'), '2027-01');
  assert.equal(billingMonth({ ...card, monthOffset: -1 }, '2026-12-30', '2027-01-07'), '2026-11');
  // Sem fechamento configurado, o usuário quer o mês da data.
  assert.equal(billingMonth({ type: 'credit_card' }, '2026-12-30', '2027-01-07'), '2026-12');
});

test('billingMonth: conta corrente ignora dia de fechamento', () => {
  assert.equal(billingMonth({ type: 'bank_account', closingDay: 5 }, '2026-09-20'), '2026-09');
});

test('parseInstallmentFromDescription reconhece só sufixos coerentes', () => {
  assert.deepEqual(parseInstallmentFromDescription('AMAZON MARKETPLACE03/12'), { current: 3, total: 12 });
  assert.deepEqual(parseInstallmentFromDescription('Loja X - Parcela 2/5'), { current: 2, total: 5 });
  assert.equal(parseInstallmentFromDescription('PAG 15/09'), null);
  assert.equal(parseInstallmentFromDescription('BOLETO 12/10 REF'), null);
  assert.equal(stripInstallmentSuffix('AMAZON MARKETPLACE03/12'), 'AMAZON MARKETPLACE');
});

test('buildInstallmentSeries gera as parcelas restantes', () => {
  const series = buildInstallmentSeries({ date: '2026-10-31', month: '2026-11', current: 2, total: 4 });
  assert.deepEqual(series.map(s => [s.current, s.date, s.month]), [
    [2, '2026-10-31', '2026-11'],
    [3, '2026-11-30', '2026-12'],
    [4, '2026-12-31', '2027-01']
  ]);
});

test('summarizeInstallments agrupa e calcula saldo devedor', () => {
  const base = { type: 'expense', description: 'Farol', account: 'Cartão', accountId: 'a1', category: 'Outros', paid: false, amount: 100, installmentGroup: 'g1' };
  const txs = [1, 2, 3, 4].map(n => ({ ...base, id: `t${n}`, month: addMonths('2026-09', n - 1), installment: { current: n, total: 4 } }));
  const [item] = summarizeInstallments(txs, '2026-10');
  assert.equal(item.currentInstallment, 2);
  assert.equal(item.remainingInstallments, 2);
  assert.equal(item.remainingDebt, 200);
  assert.equal(item.amountThisMonth, 100);
  assert.equal(summarizeInstallments(txs, '2027-01').length, 0);
});

test('computeMonthSummary não conta transferências e soma sem erro de arredondamento', () => {
  const accounts = [{ id: 'card', type: 'credit_card' }, { id: 'bank', type: 'bank_account' }];
  const txs = [
    { type: 'income', amount: 1000, accountId: 'bank', account: 'Banco', category: 'Salário & Entradas' },
    { type: 'expense', amount: 0.1, accountId: 'card', account: 'Cartão', category: 'Outros', paid: false },
    { type: 'expense', amount: 0.2, accountId: 'card', account: 'Cartão', category: 'Outros', paid: true },
    { type: 'transfer', amount: 999, accountId: 'bank', account: 'Banco', category: 'Outros' }
  ];
  const s = computeMonthSummary(txs, accounts, 100);
  assert.equal(s.totalExpense, 0.3);
  assert.equal(s.creditCardExpenses, 0.3);
  assert.equal(s.totalTransfers, 999);
  assert.equal(s.availableToSpend, 899.7);
});

test('classifyPluggyTransaction trata pagamento de fatura e aplicação automática como transferência', () => {
  const opts = { isCredit: false };
  assert.equal(classifyPluggyTransaction({ id: '1', amount: -4166, date: '2026-09-30T00:00:00Z', description: 'Pagamento de fatura Fatura Paga Latam Pass I' }, opts).type, 'transfer');
  assert.equal(classifyPluggyTransaction({ id: '2', amount: -2575.4, date: '2026-09-30T00:00:00Z', description: 'Aplicação APL APLIC AUT MAIS' }, opts).type, 'transfer');
  assert.equal(classifyPluggyTransaction({ id: '3', amount: -50, date: '2026-09-30T00:00:00Z', description: 'Pix enviado', category: 'Same person transfer - PIX' }, opts).type, 'transfer');
  assert.equal(classifyPluggyTransaction({ id: '4', amount: -78.9, date: '2026-09-29T00:00:00Z', description: 'Pagamento de boleto ITAU' }, opts).type, 'expense');
  assert.equal(classifyPluggyTransaction({ id: '5', amount: 2575.4, date: '2026-09-28T00:00:00Z', description: 'Salário PAYSMART', type: 'CREDIT' }, opts).type, 'income');
});

test('classifyPluggyTransaction prefere metadados de parcela do cartão', () => {
  const tx = classifyPluggyTransaction({
    id: '1', amount: 181.41, type: 'DEBIT', date: '2027-08-28T00:00:00Z',
    description: 'AMAZON MARKETPLACE', creditCardMetadata: { installmentNumber: 12, totalInstallments: 12 }
  }, { isCredit: true });
  assert.deepEqual(tx.installment, { current: 12, total: 12 });
  assert.equal(tx.type, 'expense');
});

test('classifyPluggyTransaction usa o valor em reais nas compras em moeda estrangeira', () => {
  const buy = { id: '1', type: 'DEBIT', date: '2026-12-21T13:08:29.000Z', description: 'JENSON USA' };
  const usd = classifyPluggyTransaction({ ...buy, amount: 96.89, currencyCode: 'USD', amountInAccountCurrency: 582.31 }, { isCredit: true });
  assert.equal(usd.amount, 582.31);
  assert.equal(usd.type, 'expense');
  const brl = classifyPluggyTransaction({ ...buy, amount: 50, currencyCode: 'BRL', amountInAccountCurrency: null }, { isCredit: true });
  assert.equal(brl.amount, 50);
});

test('classifyPluggyTransaction separa estorno e desconto do pagamento da fatura no cartão', () => {
  const card = { isCredit: true, dueDay: 7 };
  const credit = { id: '1', type: 'CREDIT', date: '2026-12-21T03:00:00Z', creditCardMetadata: { billForecastDate: '2027-01' } };
  const discount = classifyPluggyTransaction({ ...credit, amount: -33.25, description: 'Redução Mensalidade - Plano do cartão', category: 'Credit card fees' }, card);
  assert.deepEqual([discount.type, discount.refund, discount.amount, discount.billDue], ['expense', true, 33.25, '2027-01-07']);
  const payment = classifyPluggyTransaction({ ...credit, amount: -3323.86, description: 'PAGAMENTO COM SALDO', category: 'Transfers' }, card);
  assert.deepEqual([payment.type, payment.refund], ['transfer', false]);
  // Na conta corrente, valor negativo é saída de dinheiro, não estorno.
  const debit = classifyPluggyTransaction({ id: '2', amount: -78.9, type: 'DEBIT', date: '2026-12-21T03:00:00Z', description: 'Pagamento de boleto' }, { isCredit: false });
  assert.deepEqual([debit.type, debit.refund, debit.billDue], ['expense', false, null]);
});

test('computeMonthSummary abate estornos dos gastos do cartão', () => {
  const s = computeMonthSummary([
    { type: 'expense', amount: 66.5, accountId: 'card', account: 'Cartão', category: 'Contas & Fixas', paid: false },
    { type: 'expense', amount: 33.25, refund: true, accountId: 'card', account: 'Cartão', category: 'Contas & Fixas', paid: false }
  ], [{ id: 'card', type: 'credit_card' }]);
  assert.equal(s.totalExpense, 33.25);
  assert.equal(s.totalPending, 33.25);
  assert.equal(s.creditCardExpenses, 33.25);
  assert.equal(s.expensesByAccount['Cartão'], 33.25);
});

test('mapPluggyCategory reconhece categorias em inglês da Pluggy', () => {
  assert.equal(mapPluggyCategory('Groceries'), 'Alimentação');
  assert.equal(mapPluggyCategory('Pharmacy'), 'Saúde & Farmácia');
  assert.equal(mapPluggyCategory(null), 'Outros');
});

test('merchantKey ignora data, hora, códigos e parcela para reconhecer a mesma loja', () => {
  assert.equal(merchantKey('POP 21Out 08h50minSAO PAULO'), 'pop paulo');
  assert.equal(merchantKey('POP 17Out 19h28minSAO PAULO'), 'pop paulo');
  assert.equal(merchantKey('NATURA PAY*0061 2/4'), 'natura pay');
  assert.equal(merchantKey('Farmácia São João'), 'farmacia sao joao');
  assert.equal(merchantKey('AMAZON MARKETPLACE BR LTDA'), 'amazon marketplace br');
  assert.equal(merchantKey('12345'), '');
  assert.equal(merchantKey('Transferência enviada pelo Pix|Geraldo Dayrell Neto'), 'geraldo dayrell neto');
  assert.equal(merchantKey('CFC DORNELLESPORTO01/02'), 'cfc dornellesporto');
});
