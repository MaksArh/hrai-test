import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { after, before, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

let server;
let url;

async function freePort() {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");
  return port;
}

before(async () => {
  const port = await freePort();
  url = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [fileURLToPath(new URL("./server.mjs", import.meta.url))], {
    env: { ...process.env, PORT: String(port) },
    stdio: "inherit",
  });
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await fetch(url).then((reply) => reply.ok, () => false)) return;
    await delay(50);
  }
  throw new Error("Server did not start");
});

after(() => server?.kill());

async function triage(body) {
  const reply = await fetch(`${url}/api/triage`, { method: "POST", body });
  return { code: reply.status, body: await reply.json() };
}

test("a usable model reply becomes a draft", async () => {
  assert.deepEqual(await triage(JSON.stringify({ text: "Какая стоимость доставки?" })), {
    code: 200,
    body: {
      status: "ready",
      topic: "pricing",
      draft: "Спасибо за обращение. Уточним детали заявки.",
    },
  });
});

for (const body of ["", "{", "null", "{}", '{"text":""}', '{"text":"  "}', '{"text":42}']) {
  test(`invalid input is rejected: ${body || "empty body"}`, async () => {
    assert.deepEqual(await triage(body), { code: 400, body: { status: "invalid_input" } });
  });
}

for (const tag of ["[timeout]", "[error]", "[bad-json]", "[bad-topic]", "[empty-draft]"]) {
  test(`model failure goes to manual review: ${tag}`, async () => {
    const started = performance.now();
    assert.deepEqual(await triage(JSON.stringify({ text: `Где доставка? ${tag}` })), {
      code: 200,
      body: { status: "manual_review", topic: null, draft: null },
    });
    assert.ok(performance.now() - started < 1_000, "must not wait for the slow model");
  });
}
