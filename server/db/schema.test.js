import { test } from 'node:test';
import assert from 'node:assert/strict';
import { open } from './client.js';
import { migrate } from './schema.js';

test('migração da paleta troca só as cores padrão antigas', async () => {
  const db = await open(process.env.TEST_DATABASE_URL || ':memory:');
  // Simula um banco criado antes da paleta nova.
  await db.batch([
    { sql: "UPDATE categories SET color = '#f59e0b' WHERE id = 'cat-1'", args: [] },
    { sql: "UPDATE categories SET color = '#123456' WHERE id = 'cat-2'", args: [] },
    { sql: "INSERT INTO accounts (id, name, type, color) VALUES ('a1', 'Nubank', 'credit_card', '#820AD1')", args: [] },
    { sql: "INSERT INTO accounts (id, name, type, color) VALUES ('a2', 'Minha', 'bank_account', '#abcdef')", args: [] },
    { sql: 'DELETE FROM schema_version WHERE version >= 3', args: [] },
    // As migrações depois da 3 são refeitas junto.
    { sql: 'DROP TABLE idempotency_keys', args: [] },
    { sql: 'DROP TABLE forecast_rules', args: [] },
    { sql: 'DROP TABLE push_subscriptions', args: [] },
    { sql: 'DROP INDEX transactions_forecast', args: [] },
    { sql: 'ALTER TABLE transactions DROP COLUMN forecast_id', args: [] },
    { sql: 'ALTER TABLE transactions DROP COLUMN charge_to', args: [] },
    { sql: 'ALTER TABLE transactions DROP COLUMN bill_due', args: [] },
    { sql: 'ALTER TABLE transactions DROP COLUMN refund', args: [] }
  ]);

  await migrate(db);

  const color = async (sql) => (await db.execute(sql)).rows[0].color;
  assert.equal(await color("SELECT color FROM categories WHERE id = 'cat-1'"), '#BF8418');
  assert.equal(await color("SELECT color FROM categories WHERE id = 'cat-2'"), '#123456');
  assert.equal(await color("SELECT color FROM accounts WHERE id = 'a1'"), '#9E6AD3');
  assert.equal(await color("SELECT color FROM accounts WHERE id = 'a2'"), '#abcdef');
  await db.close();
});

test('migração de cobranças marca as entradas "... mãe" lançadas à mão', async () => {
  const db = await open(process.env.TEST_DATABASE_URL || ':memory:');
  const tx = (id, description, type, pluggyId = null) => ({
    sql: `INSERT INTO transactions (id, description, amount_cents, type, category, account_id, date, month, pluggy_id)
      VALUES (?, ?, 1000, ?, 'Outros', 'a1', '2026-11-10', '2026-11', ?)`,
    args: [id, description, type, pluggyId]
  });
  await db.batch([
    { sql: "INSERT INTO accounts (id, name, type, color) VALUES ('a1', 'Conta', 'bank_account', '#000')", args: [] },
    { sql: 'ALTER TABLE transactions DROP COLUMN charge_to', args: [] },
    { sql: 'ALTER TABLE transactions DROP COLUMN bill_due', args: [] },
    { sql: 'ALTER TABLE transactions DROP COLUMN refund', args: [] },
    { sql: 'DELETE FROM schema_version WHERE version >= 7', args: [] },
    tx('t1', 'Remédio mãe', 'income'),
    tx('t2', 'Mae - mercado', 'income'),
    tx('t3', 'Maestro', 'income'),
    tx('t4', 'Farmácia mãe', 'expense'),
    tx('t5', 'Pix mãe', 'income', 'pluggy-1')
  ]);

  await migrate(db);

  const { rows } = await db.execute('SELECT id, charge_to FROM transactions ORDER BY id');
  assert.deepEqual(Object.fromEntries(rows.map(r => [r.id, r.charge_to])), {
    t1: 'Mãe', t2: 'Mãe', t3: null, t4: null, t5: null
  });
  await db.close();
});
