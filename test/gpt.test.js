const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { compileFunction } = require("node:vm");

// Load the CommonJS module with local stubs, without touching the real SDK,
// dotenv, or the process-wide module cache.
function loadAI() {
  const requests = [];
  const sdk = {
    Configuration: class {},
    OpenAIApi: class {
      async createChatCompletion({ messages }) {
        requests.push(structuredClone(messages));
        return { data: { choices: [{ message: { content: "Halo!" } }] } };
      }
    },
  };
  const filename = require.resolve("../src/gpt.js");
  const load = compileFunction(fs.readFileSync(filename, "utf8"), ["module", "require"], { filename });
  const mod = { exports: {} };
  load(mod, (name) => {
    if (name === "openai") return sdk;
    if (name === "dotenv") return { config() {} };
    if (name === "fs") return fs;
    throw new Error(`Unexpected import: ${name}`);
  });
  return { AI: mod.exports, requests };
}

test("Discord waits for the first user request before sending the system role", async () => {
  const { AI, requests } = loadAI();
  const bot = new AI([]);
  const system = { role: "system", content: "Namamu Udin!" };
  const question = { role: "user", content: "Siapa namamu?" };
  bot.StartAI(system);
  assert.equal(requests.length, 0);

  const edits = [];
  await bot.MessageDiscordAI(question, { edit: (text) => edits.push(text) });
  assert.deepEqual(requests, [[system, question]]);
  assert.deepEqual(edits, ["Halo!"]);
});

test("reinitializing replaces previous system instructions and keeps conversation order", () => {
  const { AI, requests } = loadAI();
  const history = [
    { role: "user", content: "Hello" },
    { role: "assistant", content: "Hi!" },
  ];
  const bot = new AI(history);
  bot.StartAI({ role: "system", content: "Old" });
  bot.StartAI({ role: "system", content: "New" });
  assert.deepEqual(bot.msg, [{ role: "system", content: "New" }, ...history]);
  assert.equal(requests.length, 0);
});

test("an invalid prompt leaves the existing role in place", () => {
  const { AI } = loadAI();
  const bot = new AI();
  bot.StartAI("Original");
  assert.throws(() => bot.StartAI({ content: " " }), TypeError);
  assert.deepEqual(bot.msg, [{ role: "system", content: "Original" }]);
});

test("two bots seeded with the same history never share role or message state", () => {
  const { AI } = loadAI();
  const history = [{ role: "system", content: "Original" }, { role: "user", content: "Hello" }];
  const first = new AI(history);
  const second = new AI(history);
  first.StartAI({ role: "system", content: "Changed" });
  first.msg[1].content = "Edited";
  first.msg.push({ role: "user", content: "Private" });
  assert.deepEqual(second.msg, history);
  assert.equal(history[0].content, "Original");
  assert.equal(history[1].content, "Hello");
  assert.equal(history.length, 2);
});
