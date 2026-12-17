import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const TOPICS = ["delivery", "pricing", "other"];
const MODEL_TIMEOUT_MS = 300;

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function askModel(text) {
  const { topic, draft } = JSON.parse(
    await classify(text, { signal: AbortSignal.timeout(MODEL_TIMEOUT_MS) }),
  );
  if (!TOPICS.includes(topic) || typeof draft !== "string" || !draft.trim()) {
    throw new Error("Unusable model reply");
  }
  return { topic, draft };
}

async function handleTriage(request, response) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  let text;
  try {
    ({ text } = JSON.parse(Buffer.concat(chunks).toString("utf8")));
  } catch {
    return json(response, 400, { status: "invalid_input" });
  }
  if (typeof text !== "string" || !text.trim()) {
    return json(response, 400, { status: "invalid_input" });
  }
  try {
    return json(response, 200, { status: "ready", ...(await askModel(text)) });
  } catch {
    return json(response, 200, { status: "manual_review", topic: null, draft: null });
  }
}

createServer(async (request, response) => {
  if (request.method === "GET" && request.url === "/") {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    response.end(html);
    return;
  }
  if (request.method !== "POST" || request.url !== "/api/triage") {
    return json(response, 404, { status: "not_found" });
  }
  try {
    await handleTriage(request, response);
  } catch {
    json(response, 500, { status: "server_error" });
  }
}).listen(Number(process.env.PORT || 3000), "127.0.0.1");
