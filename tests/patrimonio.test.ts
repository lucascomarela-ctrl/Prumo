import { test } from "node:test";
import assert from "node:assert/strict";
import { juntarPatrimonio, lerItemPatrimonio, type ItemPatrimonio } from "../supabase/functions/_shared/patrimonio.ts";

const base = { id: "fgts-atual", grupo: "fgts", nome: "FGTS", instituicao: "Caixa", saldo: 1000.005, data: "2026-01-21", jam: 0.004, bruto: 10000 };

test("item válido é limpo e arredondado", () => {
  const r = lerItemPatrimonio({ ...base, nome: "  FGTS   atual ", extra: 1 }) as ItemPatrimonio;
  assert.equal(r.nome, "FGTS atual");
  assert.equal(r.saldo, 1000.01);
  assert.ok(!("extra" in r));
});

test("recusa dados errados", () => {
  assert.equal(lerItemPatrimonio(null), "Id inválido");
  assert.equal(lerItemPatrimonio({ ...base, grupo: "outro" }), "Grupo inválido");
  assert.equal(lerItemPatrimonio({ ...base, saldo: null }), "Saldo inválido");
  assert.equal(lerItemPatrimonio({ ...base, data: "2026-02-31" }), "Data inválida");
  assert.equal(lerItemPatrimonio({ ...base, jam: 0.4 }), "Juros do FGTS inválidos");
  const prev = { ...base, grupo: "previdencia", jam: undefined };
  assert.equal(lerItemPatrimonio(prev), "Contribuição da previdência inválida");
  assert.equal(lerItemPatrimonio({ ...prev, bruto: undefined, aliquota: 0.1 }), "Contribuição da previdência inválida");
  assert.equal(lerItemPatrimonio({ ...prev, aliquota: 10 }), "Contribuição da previdência inválida");
  assert.equal((lerItemPatrimonio({ ...prev, aliquota: 0.1 }) as ItemPatrimonio).aliquota, 0.1);
});

test("extrato novo troca o item de mesmo id e mantém os outros", () => {
  const a = lerItemPatrimonio(base) as ItemPatrimonio, b = { ...a, id: "prev" };
  const r = juntarPatrimonio([a, b], [{ ...a, saldo: 2000 }]);
  assert.deepEqual(r.map((i) => [i.id, i.saldo]), [["fgts-atual", 2000], ["prev", 1000.01]]);
  assert.deepEqual(juntarPatrimonio(r, [], ["prev"]).map((i) => i.id), ["fgts-atual"]);
});
