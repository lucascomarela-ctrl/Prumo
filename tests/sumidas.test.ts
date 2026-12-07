import { test } from "node:test";
import assert from "node:assert/strict";
import { casarSumidas, marcasParaPassar, sumidasDaJanela } from "../supabase/functions/_shared/sumidas.ts";

const tx = (id: string, data: string, valor: number, descricao: string, extra: Record<string, unknown> = {}) =>
  ({ id, conta_id: "c6", data, valor, direcao: "DEBIT", descricao, status: "PENDING", ...extra });

test("acha só as pendentes que a Pluggy não entregou mais, dentro da janela", () => {
  const banco = [
    tx("a", "2026-12-05", 132.21, "Pague Menos"),
    tx("b", "2026-12-05", 21, "MP Serginho"),
    tx("c", "2026-11-20", 50, "Antiga"),
    tx("d", "2026-12-05", 10, "Postada", { status: "POSTED" }),
    tx("wallet:x", "2026-12-05", 5, "Wallet"),
    tx("e", "2026-11-28", 9, "Na borda"),
  ];
  const r = sumidasDaJanela(banco, new Set(["b"]), "2026-11-28").map((t) => t.id);
  assert.deepEqual(r, ["a"]);
});

test("casa a pendente sumida com a recriada, 1 para 1", () => {
  const sumidas = [tx("velha1", "2026-12-05", 862.29, "Carone Coqueiral"), tx("velha2", "2026-12-05", 1.69, "Cloudflare San Francisco Usa")];
  const atuais = [
    tx("nova1", "2026-12-05", 862.29, "Carone Coqueiral"),
    tx("nova2", "2026-12-06", 1.72, "Cloudflare San Francisco Usa"), // câmbio mudou
    tx("outra", "2026-12-05", 862.29, "Carone Coqueiral"),
  ];
  assert.deepEqual(casarSumidas(sumidas, atuais), [{ sumida: "velha1", atual: "nova1" }, { sumida: "velha2", atual: "nova2" }]);
});

test("não casa compra diferente", () => {
  const sumidas = [tx("v", "2026-12-05", 100, "Padaria Central")];
  assert.deepEqual(casarSumidas(sumidas, [tx("n", "2026-12-05", 105, "Posto Shell")]), []); // valor diferente e nome diferente
  assert.deepEqual(casarSumidas(sumidas, [tx("n", "2026-12-12", 100, "Padaria Central")]), []); // longe demais
  assert.deepEqual(casarSumidas(sumidas, [tx("n", "2026-12-08", 100, "Posto Shell")]), []); // mesmo valor, nome e dia diferentes
  assert.deepEqual(casarSumidas(sumidas, [{ ...tx("n", "2026-12-05", 100, "Padaria Central"), conta_id: "nubank" }]), []);
  assert.deepEqual(casarSumidas(sumidas, [{ ...tx("n", "2026-12-05", 100, "Padaria Central"), direcao: "CREDIT" }]), []);
});

test("passa a revisão do Lucas, por cima da pré-classificação", () => {
  const velha = { categoria: "Saúde", subcategoria: "Farmácia", essencial: true, origem_categoria: "manual", titular: "Lucas", origem_titular: "manual", revisado_em: "2026-12-05T22:00:00Z" };
  const c = marcasParaPassar(velha, { categoria: "Outros", titular: null, revisado_em: null });
  assert.equal(c.categoria, "Saúde");
  assert.equal(c.subcategoria, "Farmácia");
  assert.equal(c.titular, "Lucas");
  assert.equal(c.revisado_em, "2026-12-05T22:00:00Z");
});

test("sem revisão, só preenche o que estiver vazio", () => {
  const c = marcasParaPassar({ categoria: "Saúde", titular: "Lucas", origem_titular: "cartao" }, { categoria: "Outros", titular: null });
  assert.equal(c.categoria, undefined);
  assert.equal(c.titular, "Lucas");
  assert.equal(c.revisado_em, undefined);
});
