import { test } from "node:test";
import assert from "node:assert/strict";
import { acharCategoria, interpretar, lerValor } from "../supabase/functions/_shared/comandos.ts";

const hoje = "2026-11-29";

test("valores em formato brasileiro", () => {
  assert.equal(lerValor("32,50"), 32.5);
  assert.equal(lerValor("1.234,56"), 1234.56);
  assert.equal(lerValor("R$45"), 45);
  assert.equal(lerValor("abc"), null);
  assert.equal(lerValor("0"), null);
});

test("lançamento no Ticket", () => {
  assert.deepEqual(interpretar("/ticket 32,50 almoço restaurante", hoje), {
    tipo: "ticket", valor: 32.5, descricao: "almoço restaurante", direcao: "DEBIT", data: null,
  });
  assert.deepEqual(interpretar("/ticket 18 padaria 27/11", hoje), {
    tipo: "ticket", valor: 18, descricao: "padaria", direcao: "DEBIT", data: "2026-11-27",
  });
  assert.deepEqual(interpretar("/ticket recarga 1.200,00", hoje), {
    tipo: "ticket", valor: 1200, descricao: "Recarga Ticket", direcao: "CREDIT", data: null,
  });
  assert.equal(interpretar("/ticket almoço", hoje).tipo, "erro");
});

test("data sem ano no futuro é do ano passado", () => {
  const c = interpretar("/ticket 10 lanche 15/12", hoje);
  assert.equal(c.tipo === "ticket" && c.data, "2025-12-15");
});

test("correção de categoria", () => {
  assert.deepEqual(interpretar("/cat 123 mercado", hoje), { tipo: "cat", codigo: 123, categoria: "Mercado" });
  assert.deepEqual(interpretar("/cat #7 saude", hoje), { tipo: "cat", codigo: 7, categoria: "Saúde" });
  assert.equal(interpretar("/cat 7 xyz", hoje).tipo, "erro");
});

test("achar categoria por trecho", () => {
  assert.equal(acharCategoria("combust"), "Combustível");
  assert.equal(acharCategoria("restaurantes"), "Restaurantes e delivery");
  assert.equal(acharCategoria("outras"), null); // ambíguo
});

test("semana e ajuda", () => {
  assert.deepEqual(interpretar("/semana passada", hoje), { tipo: "semana", anterior: true });
  assert.deepEqual(interpretar("/semana@PrumoBot", hoje), { tipo: "semana", anterior: false });
  assert.equal(interpretar("oi", hoje).tipo, "ajuda");
});
