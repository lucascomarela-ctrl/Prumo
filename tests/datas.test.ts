import { test } from "node:test";
import assert from "node:assert/strict";
import { dataPluggyParaBrasilia, hojeBrasilia, semanaDe, somarDias } from "../supabase/functions/_shared/datas.ts";

test("semana de segunda a domingo", () => {
  assert.deepEqual(semanaDe("2026-11-29"), { inicio: "2026-11-23", fim: "2026-11-29" }); // domingo
  assert.deepEqual(semanaDe("2026-11-23"), { inicio: "2026-11-23", fim: "2026-11-29" }); // segunda
});

test("datas da Pluggy em Brasília", () => {
  assert.equal(dataPluggyParaBrasilia("2026-11-24T00:00:00.000Z"), "2026-11-24");
  assert.equal(dataPluggyParaBrasilia("2026-11-25T01:30:00.000Z"), "2026-11-24");
  assert.equal(dataPluggyParaBrasilia("2026-11-25T15:00:00.000Z"), "2026-11-25");
});

test("hoje em Brasília e soma de dias", () => {
  assert.equal(hojeBrasilia(new Date("2026-11-29T02:00:00Z")), "2026-11-28");
  assert.equal(somarDias("2026-12-30", 3), "2027-01-02");
});
