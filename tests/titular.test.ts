import { test } from "node:test";
import assert from "node:assert/strict";
import { contaComTitular, finalDoCartao, sugerirTitular } from "../supabase/functions/_shared/titular.ts";

const regras = [
  { tipo: "cartao" as const, valor: "2290", titular: "Pessoa" },
  { tipo: "padrao" as const, valor: "uber trip", titular: "Empresa" },
  { tipo: "padrao" as const, valor: "uber", titular: "Pessoa" },
];

test("só cartões do C6 têm titular", () => {
  assert.equal(contaComTitular({ tipo: "CREDIT", instituicao: "C6 Bank", nome: "C6 Carbon" }), true);
  assert.equal(contaComTitular({ tipo: "BANK", instituicao: "C6 Bank", nome: "Conta corrente" }), false);
  assert.equal(contaComTitular({ tipo: "CREDIT", instituicao: "Nubank", nome: "Nubank" }), false);
  assert.equal(contaComTitular(null), false);
});

test("final do cartão vem dos últimos 4 dígitos", () => {
  assert.equal(finalDoCartao("5162XXXXXXXX2290"), "2290");
  assert.equal(finalDoCartao("**** 4417"), "4417");
  assert.equal(finalDoCartao("12"), null);
  assert.equal(finalDoCartao(null), null);
});

test("final do cartão vence a regra de estabelecimento", () => {
  assert.deepEqual(sugerirTitular({ descricao: "UBER *TRIP HELP.UBER.COM", finalCartao: "2290" }, regras), { titular: "Pessoa", origem: "cartao" });
});

test("regra de estabelecimento mais específica vence", () => {
  assert.deepEqual(sugerirTitular({ descricao: "UBER *TRIP HELP.UBER.COM", finalCartao: "4417" }, regras), { titular: "Empresa", origem: "regra" });
  assert.deepEqual(sugerirTitular({ descricao: "UBER EATS", finalCartao: null }, regras), { titular: "Pessoa", origem: "regra" });
});

test("sem pista não sugere nada", () => {
  assert.equal(sugerirTitular({ descricao: "PADARIA CENTRAL", finalCartao: "4417" }, regras), null);
});
