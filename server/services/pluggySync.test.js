// Sincronização com a API da Pluggy simulada (fetch interceptado).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { open, setDb } from '../db/client.js';
import * as pluggySync from './pluggySync.js';
import * as transactionsService from './transactions.js';
import * as accountsService from './accounts.js';

const realFetch = globalThis.fetch;

const PLUGGY = {
  'POST /auth': { apiKey: 'k' },
  'GET /items': { results: [{ id: 'item-1' }] },
  'PATCH /items/item-1': {},
  'GET /items/item-1': { id: 'item-1', status: 'UPDATED', connector: { name: 'Itaú' } },
  'GET /accounts?itemId=item-1': {
    results: [
      { id: 'pa-card', type: 'CREDIT', subtype: 'CREDIT_CARD', name: 'Itaú Múltiplo' },
      { id: 'pa-bank', type: 'BANK', subtype: 'CHECKING_ACCOUNT', name: 'Itaú Conta' }
    ]
  },
  'GET /v2/transactions?accountId=pa-card': {
    results: [
      { id: 'c1', amount: 50, type: 'DEBIT', date: '2026-10-10T03:00:00Z', description: 'PADARIA', category: 'Bakery' },
      { id: 'c2', amount: 120, type: 'DEBIT', date: '2026-10-29T03:00:00Z', description: 'LOJA 02/03' },
      { id: 'c3', amount: -170, type: 'CREDIT', date: '2026-10-05T03:00:00Z', description: 'Pagamento recebido' }
    ]
  },
  'GET /v2/transactions?accountId=pa-bank': {
    results: [
      { id: 'b1', amount: 3000, type: 'CREDIT', date: '2026-10-01T03:00:00Z', description: 'Salário EMPRESA' }
    ],
    // A Pluggy devolve em `next` a query string completa da próxima página.
    next: '?accountId=pa-bank&after=cursor-2'
  },
  'GET /v2/transactions?accountId=pa-bank&after=cursor-2': {
    results: [
      { id: 'b2', amount: -170, type: 'DEBIT', date: '2026-10-05T03:00:00Z', description: 'Pagamento de fatura Itau' }
    ]
  }
};

before(async () => {
  process.env.PLUGGY_CLIENT_ID = 'id';
  process.env.PLUGGY_CLIENT_SECRET = 'secret';
  setDb(await open(process.env.TEST_DATABASE_URL || ':memory:'));
  globalThis.fetch = async (url, options = {}) => {
    const u = new URL(url);
    const key = `${options.method || 'GET'} ${u.pathname}${u.search}`;
    if (!(key in PLUGGY)) return new Response('not found', { status: 404 });
    return Response.json(PLUGGY[key]);
  };
});

after(() => {
  globalThis.fetch = realFetch;
});

test('primeiro sync cria contas e lançamentos com fatura e transferências corretas', async () => {
  const result = await pluggySync.sync({ period: 'all' });
  assert.equal(result.importedCount, 5);

  const accounts = await accountsService.list();
  const card = accounts.find(a => a.pluggyAccountId === 'pa-card');
  assert.equal(card.name, 'Cartão Itaú Múltiplo');
  assert.equal(card.closingDay, 29);

  const oct = await transactionsService.getMonth('2026-10');
  // Padaria (50) entra em outubro; LOJA 02/03 do dia 29 vai para novembro.
  assert.equal(oct.summary.totalExpense, 50);
  assert.equal(oct.summary.totalIncome, 3000);
  // Pagamento da fatura (dos dois lados) não conta como gasto nem receita.
  assert.equal(oct.summary.totalTransfers, 340);

  const nov = await transactionsService.getMonth('2026-11');
  assert.deepEqual(nov.transactions.map(t => t.installment), [{ current: 2, total: 3 }]);
});

test('sync repetido é idempotente e respeita edições e exclusões do usuário', async () => {
  const accounts = await accountsService.list();
  const card = accounts.find(a => a.pluggyAccountId === 'pa-card');
  await accountsService.update(card.id, { name: 'Meu Itaú' });

  const oct = await transactionsService.getMonth('2026-10');
  const padaria = oct.transactions.find(t => t.description === 'PADARIA');
  const salario = oct.transactions.find(t => t.description === 'Salário EMPRESA');
  await transactionsService.update(padaria.id, { category: 'Alimentação' });
  await transactionsService.remove(salario.id);

  const result = await pluggySync.sync({ period: 'all' });
  assert.equal(result.importedCount, 0);

  const after = await transactionsService.getMonth('2026-10');
  assert.equal(after.transactions.find(t => t.description === 'PADARIA').category, 'Alimentação');
  assert.equal(after.transactions.find(t => t.description === 'PADARIA').account, 'Meu Itaú');
  assert.equal(after.transactions.some(t => t.description === 'Salário EMPRESA'), false);
});

test('clearExisting só apaga depois de buscar os dados', async () => {
  const result = await pluggySync.sync({ period: 'all', clearExisting: true });
  assert.equal(result.importedCount, 5);
  assert.equal((await accountsService.list()).length, 2);
});

test('sincronizações simultâneas rodam uma de cada vez, sem duplicar', async () => {
  const results = await Promise.all([
    pluggySync.sync({ period: 'all', clearExisting: true }),
    pluggySync.sync({ period: 'all' })
  ]);
  assert.equal(results[0].importedCount, 5);
  assert.equal(results[1].importedCount, 0);
  assert.equal(results[1].updatedCount, 5);
});

test('categoria escolhida para uma loja corrige as outras em "Outros" e vale nas próximas sincronizações', async () => {
  const card = (await accountsService.list()).find(a => a.pluggyAccountId === 'pa-card');
  const [manual] = await transactionsService.create({
    description: 'LOJA', amount: 10, type: 'expense', category: 'Outros', accountId: card.id, date: '2026-10-12'
  });
  const synced = (await transactionsService.getMonth('2026-11')).transactions.find(t => t.description.startsWith('LOJA'));
  assert.equal(synced.category, 'Outros');

  const { recategorized } = await transactionsService.update(synced.id, { category: 'Compras & Vestuário' });
  assert.equal(recategorized, 1);
  const months = [...(await transactionsService.getMonth('2026-10')).transactions, ...(await transactionsService.getMonth('2026-11')).transactions];
  assert.equal(months.find(t => t.id === manual.id).category, 'Compras & Vestuário');

  await pluggySync.sync({ period: 'all', clearExisting: true });
  const reimported = (await transactionsService.getMonth('2026-11')).transactions.find(t => t.description.startsWith('LOJA'));
  assert.equal(reimported.category, 'Compras & Vestuário');
});

test('salário que cai no banco cumpre a previsão manual em vez de somar por cima', async () => {
  await pluggySync.sync({ period: 'all', clearExisting: true });
  const bank = (await accountsService.list()).find(a => a.pluggyAccountId === 'pa-bank');

  // Mock: "Salário EMPRESA" de R$ 3.000 cai na conta em 01/10. Previsão manual de R$ 3.500 no dia 30.
  const before = (await transactionsService.getMonth('2026-10')).summary.totalIncome;
  const [forecast] = await transactionsService.create({
    description: 'Salário', amount: 3500, type: 'income', accountId: bank.id, date: '2026-10-30'
  });

  const oct = await transactionsService.getMonth('2026-10');
  const deposit = oct.transactions.find(t => t.description === 'Salário EMPRESA');
  assert.equal(deposit.forecastId, forecast.id);
  assert.equal(deposit.forecastDescription, 'Salário');
  assert.deepEqual(oct.transactions.find(t => t.id === forecast.id).forecast, { received: 3000, remaining: 500 });
  assert.equal(oct.summary.totalIncome, before + 500);
  assert.equal(oct.summary.incomeForecastPending, 500);

  // Sincronizar de novo mantém o vínculo; desligar à mão não é desfeito pelo próximo sync.
  await pluggySync.sync({ period: 'all' });
  assert.equal((await transactionsService.getMonth('2026-10')).transactions.find(t => t.id === deposit.id).forecastId, forecast.id);
  await transactionsService.setForecast(deposit.id, null);
  await pluggySync.sync({ period: 'all' });
  const after = await transactionsService.getMonth('2026-10');
  assert.equal(after.transactions.find(t => t.id === deposit.id).forecastId, 'none');
  assert.equal(after.summary.totalIncome, before + 3500);
});

test('mês da fatura informado pelo banco e estorno sobrevivem a edição e a mudança de fechamento', async () => {
  const { results: [card] } = PLUGGY['GET /accounts?itemId=item-1'];
  card.creditData = { balanceDueDate: '2026-11-07' };
  const bill = { creditCardMetadata: { billForecastDate: '2026-11' } };
  PLUGGY['GET /v2/transactions?accountId=pa-card'].results = [
    { id: 'f1', amount: 80, type: 'DEBIT', date: '2026-10-30T03:00:00Z', description: 'PARCELA 02/10', ...bill },
    { id: 'f2', amount: -30, type: 'CREDIT', date: '2026-10-15T03:00:00Z', description: 'Estorno LOJA', ...bill },
    { id: 'f3', amount: -500, type: 'CREDIT', date: '2026-10-01T03:00:00Z', description: 'PAGAMENTO COM SALDO', category: 'Transfers', ...bill }
  ];
  await pluggySync.sync({ period: 'all', clearExisting: true });

  const account = (await accountsService.list()).find(a => a.pluggyAccountId === 'pa-card');
  const total = async () => (await transactionsService.getMonth('2026-10')).summary.creditCardExpenses;
  assert.equal(await total(), 50);

  // Trocar a categoria do estorno não o transforma em gasto, nem tira a parcela da fatura.
  const oct = await transactionsService.getMonth('2026-10');
  for (const t of oct.transactions.filter(t => t.accountId === account.id && t.type === 'expense')) {
    await transactionsService.update(t.id, { category: 'Alimentação' });
  }
  assert.equal(await total(), 50);

  await accountsService.update(account.id, { closingDay: 28 });
  assert.equal(await total(), 50);
});
