import { test } from "node:test";
import assert from "node:assert/strict";
import { bancoDoCartao, conciliar, escolherConta, lerValor } from "../supabase/functions/_shared/wallet.ts";

test("lê valores do Atalhos em vários formatos", () => {
  assert.equal(lerValor("R$ 45,90"), 45.9);
  assert.equal(lerValor("R$ 1.234,56"), 1234.56);
  assert.equal(lerValor("1,234.56"), 1234.56);
  assert.equal(lerValor("45.90"), 45.9);
  assert.equal(lerValor("1.234"), 1234);
  assert.equal(lerValor("BRL 12"), 12);
  assert.equal(lerValor(7.5), 7.5);
  assert.equal(lerValor("R$ 0,00"), null);
  assert.equal(lerValor(""), null);
  assert.equal(lerValor("abc"), null);
});

const contas = [
  { id: "c6c", tipo: "CREDIT", nome: "BANDEIRADO", instituicao: "C6 Bank" },
  { id: "c6b", tipo: "BANK", nome: "Conta", instituicao: "C6 Bank" },
  { id: "nu", tipo: "CREDIT", nome: "Platinum", instituicao: "Nubank" },
  { id: "man", tipo: "MANUAL", nome: "Apple Wallet", instituicao: "Apple Wallet" },
];

test("acha o banco e a conta pelo nome do cartão", () => {
  assert.equal(bancoDoCartao("C6 Carbon"), "C6");
  assert.equal(bancoDoCartao("Nubank"), "Nubank");
  assert.equal(bancoDoCartao("Cartão da firma"), null);
  assert.equal(escolherConta("C6 Carbon", contas), "c6c");
  assert.equal(escolherConta("C6 débito", contas), "c6b");
  assert.equal(escolherConta("Nubank", contas), "nu");
  assert.equal(escolherConta("Outro", contas), null);
});

test("concilia o gasto do Wallet com o lançamento do banco", () => {
  const banco = (id: string) => (id.startsWith("c6") ? "C6" : id === "nu" ? "Nubank" : null);
  const wallet = [
    { id: "wallet:1", conta_id: "c6c", data: "2026-12-02", valor: 45.9, descricao: "Padaria Pão Quente" },
    { id: "wallet:2", conta_id: "man", data: "2026-12-02", valor: 20, descricao: "Uber" },
  ];
  const cand = [
    { id: "p1", conta_id: "nu", data: "2026-12-02", valor: "45.90", descricao: "PADARIA PAO QUENTE" }, // outro banco
    { id: "p2", conta_id: "c6c", data: "2026-12-03", valor: "45.90", descricao: "PADARIA PAO QUENTE LTDA" },
    { id: "p3", conta_id: "nu", data: "2026-12-01", valor: "20.00", descricao: "UBER *TRIP" },
    { id: "p4", conta_id: "nu", data: "2026-12-20", valor: "20.00", descricao: "UBER *TRIP" }, // fora da janela
  ];
  assert.deepEqual(conciliar(wallet, cand, banco, "man"), [{ wallet: "wallet:1", banco: "p2" }, { wallet: "wallet:2", banco: "p3" }]);
});

test("um lançamento do banco serve a um só gasto", () => {
  const wallet = [
    { id: "w1", conta_id: "man", data: "2026-12-02", valor: 10, descricao: "Café" },
    { id: "w2", conta_id: "man", data: "2026-12-02", valor: 10, descricao: "Café" },
  ];
  const cand = [{ id: "p1", conta_id: "nu", data: "2026-12-02", valor: 10, descricao: "CAFE" }];
  assert.equal(conciliar(wallet, cand, () => null, "man").length, 1);
});

import { repetidosWallet } from "../supabase/functions/_shared/wallet.ts";
test("aviso repetido do mesmo pagamento vira um só", () => {
  const l = [
    { id: "a", conta_id: "manual-wallet", data: "2026-12-05", valor: 5.59, criado_em: "2026-12-05T18:20:10Z" },
    { id: "b", conta_id: "c6c", data: "2026-12-05", valor: "5.59", criado_em: "2026-12-05T18:20:12Z" },
    { id: "c", conta_id: "c6c", data: "2026-12-05", valor: 5.59, criado_em: "2026-12-05T19:30:00Z" }, // outra compra, 1h depois
    { id: "d", conta_id: "c6c", data: "2026-12-05", valor: 9, criado_em: "2026-12-05T18:20:12Z" },
  ];
  assert.deepEqual(repetidosWallet(l, "manual-wallet"), ["a"]);
});
