import { test } from "node:test";
import assert from "node:assert/strict";
import { criarConferir, ligarConta, podeEntrar, sessaoDoCabecalho } from "../supabase/functions/_shared/conta.ts";

const conferir = async (s: string) => (s === "a.b.c" ? { uid: "u1", email: "dono@exemplo.com" } : s === "x.y.z" ? { uid: "u2", email: "outro@exemplo.com" } : null);

test("sessão só vale se for um JWT", () => {
  assert.equal(sessaoDoCabecalho("Bearer a.b.c"), "a.b.c");
  assert.equal(sessaoDoCabecalho("Bearer qualquer-coisa"), "");
  assert.equal(sessaoDoCabecalho(null), "");
});

test("entra com a chave, ou com a sessão da conta ligada", async () => {
  const ligada = async () => ({ uid: "u1" });
  assert.equal(await podeEntrar(true, "", ligada, conferir), true);
  assert.equal(await podeEntrar(false, "", ligada, conferir), false);
  assert.equal(await podeEntrar(false, "a.b.c", ligada, conferir), true);
  assert.equal(await podeEntrar(false, "x.y.z", ligada, conferir), false, "outra conta não entra");
  assert.equal(await podeEntrar(false, "n.a.o", ligada, conferir), false, "sessão inválida não entra");
  assert.equal(await podeEntrar(false, "a.b.c", async () => null, conferir), false, "sem conta ligada ninguém entra pela sessão");
  assert.equal(await podeEntrar(false, "a.b.c", ligada, async () => { throw new Error("fora do ar"); }), false);
});

test("ligar a conta exige a chave e não troca a conta já ligada", async () => {
  assert.match((await ligarConta(false, "a.b.c", null, conferir)).erro!, /chave do app/);
  assert.match((await ligarConta(true, "n.a.o", null, conferir)).erro!, /inválida/);
  assert.deepEqual(await ligarConta(true, "a.b.c", null, conferir), { gravar: { uid: "u1", email: "dono@exemplo.com" } });
  assert.deepEqual(await ligarConta(true, "a.b.c", { uid: "u1" }, conferir), { gravar: { uid: "u1", email: "dono@exemplo.com" } });
  assert.match((await ligarConta(true, "x.y.z", { uid: "u1" }, conferir)).erro!, /outra conta/);
});

test("conferir chama o servidor de contas e guarda a resposta", async () => {
  let n = 0;
  const buscar = (async (url: string, op: RequestInit) => {
    n++;
    assert.equal(url, "https://contas.exemplo/ia/conta/sessao");
    const ok = (op.headers as Record<string, string>).Authorization === "Bearer q.w.e";
    return new Response(JSON.stringify(ok ? { uid: "u9", email: "e@e.com" } : { erro: "sessão expirada" }), { status: ok ? 200 : 401 });
  }) as unknown as typeof fetch;
  const c = criarConferir("https://contas.exemplo/ia/", buscar, () => 1000);
  assert.deepEqual(await c("q.w.e"), { uid: "u9", email: "e@e.com" });
  assert.deepEqual(await c("q.w.e"), { uid: "u9", email: "e@e.com" });
  assert.equal(n, 1, "segunda vez vem da memória");
  assert.equal(await c("r.u.im"), null);
});
