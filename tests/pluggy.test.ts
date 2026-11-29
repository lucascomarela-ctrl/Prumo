import { test } from "node:test";
import assert from "node:assert/strict";
import { linhaTransacao } from "../supabase/functions/_shared/pluggy.ts";

test("transação de cartão da Pluggy vira linha do banco", () => {
  const l = linhaTransacao({
    id: "t1",
    accountId: "a1",
    date: "2026-11-24T00:00:00.000Z",
    description: "MERCADOLIVRE*2PRODUTOS",
    amount: 159.2,
    type: "DEBIT",
    status: "POSTED",
    category: "Online shopping",
    creditCardMetadata: { installmentNumber: 2, totalInstallments: 3, payeeMCC: 5999 },
  });
  assert.equal(l.valor, 159.2);
  assert.equal(l.direcao, "DEBIT");
  assert.equal(l.parcela, "2/3");
  assert.equal(l.mcc, 5999);
  assert.equal(l.data, "2026-11-24");
  assert.equal("categoria" in l, false); // nunca sobrescreve categoria existente
});

test("valor negativo da conta corrente vira positivo com direção", () => {
  const l = linhaTransacao({ id: "t2", accountId: "a1", date: "2026-11-24T00:00:00.000Z", description: "PIX", amount: -50.456, type: "DEBIT" });
  assert.equal(l.valor, 50.46);
});

test("banco real vem do nome da conta, não do conector MeuPluggy", async () => {
  const { instituicaoReal } = await import("../supabase/functions/_shared/pluggy.ts");
  assert.equal(instituicaoReal("BTG Banking", "MeuPluggy"), "BTG");
  assert.equal(instituicaoReal("itau", "MeuPluggy"), "Itaú");
  assert.equal(instituicaoReal("Nubank Ultravioleta", "MeuPluggy"), "Nubank");
  assert.equal(instituicaoReal("C6 Carbon", "MeuPluggy"), "C6 Bank");
  assert.equal(instituicaoReal("Conta qualquer", "Banco X"), "Banco X");
});
