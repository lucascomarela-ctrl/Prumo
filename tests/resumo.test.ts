import { test } from "node:test";
import assert from "node:assert/strict";
import { dataPluggyParaBrasilia, montarResumo, semanaDe, totalizar, type TransacaoResumo } from "../supabase/functions/_shared/resumo.ts";

const tx = (p: Partial<TransacaoResumo>): TransacaoResumo => ({
  codigo: 1, data: "2026-11-24", descricao: "X", valor: 10, direcao: "DEBIT", categoria: "Mercado", conta: "C6 cartão", ...p,
});

test("semana de segunda a domingo", () => {
  assert.deepEqual(semanaDe("2026-11-29"), { inicio: "2026-11-23", fim: "2026-11-29" }); // domingo
  assert.deepEqual(semanaDe("2026-11-23"), { inicio: "2026-11-23", fim: "2026-11-29" }); // segunda
});

test("datas da Pluggy em Brasília", () => {
  assert.equal(dataPluggyParaBrasilia("2026-11-24T00:00:00.000Z"), "2026-11-24");
  assert.equal(dataPluggyParaBrasilia("2026-11-25T01:30:00.000Z"), "2026-11-24");
  assert.equal(dataPluggyParaBrasilia("2026-11-25T15:00:00.000Z"), "2026-11-25");
});

test("fatura e transferências não entram nos totais; estorno abate", () => {
  const t = totalizar([
    tx({ valor: 100 }),
    tx({ valor: 30, direcao: "CREDIT" }), // estorno no cartão
    tx({ valor: 500, categoria: "Pagamento de fatura" }),
    tx({ valor: 200, categoria: "Transferência entre contas", direcao: "CREDIT" }),
    tx({ valor: 5000, categoria: "Salário", direcao: "CREDIT" }),
    tx({ valor: 7, categoria: null }),
  ]);
  assert.equal(t.despesas, 70);
  assert.equal(t.entradas, 5000);
  assert.equal(t.porCategoria.get("Mercado"), 70);
  assert.equal(t.semCategoria.length, 1);
});

test("texto do resumo", () => {
  const txt = montarResumo(
    [
      tx({ data: "2026-11-24", valor: 300, descricao: "EXTRABOM" }),
      tx({ data: "2026-11-25", valor: 5000, categoria: "Salário", direcao: "CREDIT" }),
      tx({ data: "2026-11-26", valor: 12, categoria: null, codigo: 42, descricao: "ABC <LTDA>" }),
      tx({ data: "2026-11-10", valor: 400 }), // semana anterior
    ],
    "2026-11-23",
    "2026-11-29",
  );
  assert.match(txt, /semana de 23\/11 a 29\/11/);
  assert.match(txt, /Despesas: <b>R\$\s300,00<\/b>/);
  assert.match(txt, /Entradas: <b>R\$\s5\.000,00<\/b>/);
  assert.match(txt, /#42/);
  assert.match(txt, /ABC &lt;LTDA&gt;/);
  assert.match(txt, /média R\$\s100,00/); // 400 nas 4 semanas anteriores
});
