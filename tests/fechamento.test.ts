import { test } from "node:test";
import assert from "node:assert/strict";
import { montarFechamento, nomeCurtoConta } from "../supabase/functions/_shared/fechamento.ts";

const contas = [
  { id: "a", tipo: "CREDIT", nome: "BANDEIRADO", instituicao: "MeuPluggy" },
  { id: "b", tipo: "BANK", nome: "Conta corrente", instituicao: "Itaú Unibanco" },
];

test("nome curto da conta usa banco e tipo", () => {
  assert.equal(nomeCurtoConta(contas[0]), "C6 cartão");
  assert.equal(nomeCurtoConta(contas[1]), "Itaú conta");
  assert.equal(nomeCurtoConta(undefined), "Outra conta");
  assert.equal(nomeCurtoConta({ id: "n", tipo: "BANK", nome: "Conta", instituicao: "Nu Pagamentos S.A." }), "Nubank conta");
});

test("fechamento agrupa por conta e conta pendentes", () => {
  const f = montarFechamento([
    { conta_id: "a", valor: "100.5", direcao: "DEBIT", revisado_em: null },
    { conta_id: "a", valor: 20, direcao: "DEBIT", revisado_em: "2026-12-01T10:00:00Z" },
    { conta_id: "b", valor: 3000, direcao: "CREDIT", revisado_em: null },
  ], contas);
  assert.equal(f.total, 3);
  assert.equal(f.pendentes, 2);
  assert.deepEqual(f.porConta.map((l) => [l.conta, l.novos, l.saidas]), [["C6 cartão", 2, 120.5], ["Itaú conta", 1, 0]]);
  assert.equal(f.titulo, "Fechamento do dia: 3 lançamentos novos");
  assert.match(f.corpo, /C6 cartão: 2 \(R\$ 120,50\)/);
  assert.match(f.corpo, /2 esperam sua validação/);
});

test("fechamento sem nada novo", () => {
  const f = montarFechamento([], contas);
  assert.equal(f.total, 0);
  assert.equal(f.titulo, "Fechamento do dia: nada novo");
});
