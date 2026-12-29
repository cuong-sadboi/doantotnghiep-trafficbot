import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const source = readFileSync(new URL("../src/lib/local-workspace.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
const { getLocalSource, localFetch, importLocalLogs, resetLocalWorkspace } = await import(
  "data:text/javascript;base64," + Buffer.from(outputText).toString("base64")
);
const post = (path, payload) => localFetch(path, { method: "POST", body: JSON.stringify(payload) });
const get = async path => (await localFetch(path)).json();

test("local streams, incidents, filtering and rules never contact the server", async t => {
  const store = new Map();
  globalThis.window = { sessionStorage: {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: k => store.delete(k),
  } };
  t.after(() => { delete globalThis.window; });
  const network = t.mock.method(globalThis, "fetch", () => { throw Error("Unexpected network request"); });
  const rules = "/firewall/rules";
  assert.equal(getLocalSource(), "sample");
  assert.equal((await get("/streams/entries")).length, 360);
  assert.equal((await post("/streams/config", { apiToken: "example-only" })).status, 403);
  assert.equal((await post("/streams/config", { ddosEnabled: true })).status, 201);
  const [rule] = await get(rules);
  assert.equal(rule.action, "RATE_LIMIT");
  assert.equal((await post(rules, { ip: rule.ip, action: "BLOCK" })).status, 201);
  assert.equal((await get(rules))[0].action, "BLOCK");
  await localFetch(rules + "/" + rule.ip, { method: "DELETE" });
  assert.equal((await get(rules)).some(r => r.ip === rule.ip), false);
  assert.equal((await post(rules, { ip: "999.999.1.1", action: "BLOCK" })).status, 400);

  const logs = readFileSync(new URL("../../../examples/sample.log.txt", import.meta.url), "utf8");
  assert.equal(importLocalLogs(logs.replace("/home ", "/home?private_query=test ")), 6);
  assert.equal(getLocalSource(), "file");
  assert.equal(importLocalLogs("invalid log"), 0);
  assert.equal((await get("/streams/entries")).length, 6);
  assert.equal((await get("/streams/entries?endDate=2025-01-01")).length, 0);
  assert.equal((await get("/streams/entries?limit=2")).length, 2);
  assert.doesNotMatch([...store.values()].join(""), /private_query|example-only/);
  assert.throws(() => importLocalLogs("x".repeat(1048577)));
  resetLocalWorkspace();
  assert.equal(store.size, 0);
  assert.equal(getLocalSource(), "sample");
  assert.equal(network.mock.callCount(), 0);
});
