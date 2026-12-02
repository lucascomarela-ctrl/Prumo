import { test } from "node:test";
import assert from "node:assert/strict";
import { filtrarDuplicadas } from "../supabase/functions/_shared/duplicadas.ts";

test("conta refeita não duplica o histórico", () => {
  const antigas = [
    { data: "2026-11-30", valor: "59.16", direcao: "DEBIT", descricao: "IFOOD *RESTAURANTE" },
    { data: "2026-11-30", valor: 10, direcao: "DEBIT", descricao: "Padaria" },
  ];
  const novas = [
    { id: "a", data: "2026-11-30", valor: 59.16, direcao: "DEBIT", descricao: "Ifood  *Restaurante" },
    { id: "b", data: "2026-11-30", valor: 10, direcao: "DEBIT", descricao: "Padaria" },
    { id: "c", data: "2026-11-30", valor: 10, direcao: "DEBIT", descricao: "Padaria" },
    { id: "d", data: "2026-12-01", valor: 80, direcao: "DEBIT", descricao: "Mercado" },
  ];
  assert.deepEqual(filtrarDuplicadas(novas, antigas).map((t) => t.id), ["c", "d"]);
});
