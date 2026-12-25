import test, { beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import handler from "../api/send-message.js";

const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_FETCH = globalThis.fetch;

const VALID_BODY = {
  name: "Ahmed Youssef",
  email: "ahmed@example.com",
  subject: "Project Inquiry",
  message: "Line 1\nLine 2\r\nLine 3",
};

function createMockRes() {
  const res = {
    statusCode: 200,
    payload: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.payload = body;
      return this;
    },
  };
  return res;
}

beforeEach(() => {
  process.env = {
    ...ORIGINAL_ENV,
    GOOGLE_SCRIPT_URL: "https://script.google.com/macros/s/test/exec",
    TELEGRAM_BOT_TOKEN: "test-bot-token",
    TELEGRAM_CHAT_ID: "123456789",
  };
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
  globalThis.fetch = ORIGINAL_FETCH;
});

test("rejects non-POST requests with 405", async () => {
  const res = createMockRes();
  await handler({ method: "GET", body: VALID_BODY }, res);

  assert.equal(res.statusCode, 405);
  assert.deepEqual(res.payload, {
    success: false,
    sheetSaved: false,
    telegramNotified: false,
    error: "Method not allowed",
  });
});

test("rejects missing or invalid fields with 400 without calling external APIs", async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    throw new Error("Should not be called");
  };

  const invalidCases = [
    null,
    "not-json",
    { ...VALID_BODY, name: "   " },
    { ...VALID_BODY, email: "not-an-email" },
    { ...VALID_BODY, subject: "" },
    { ...VALID_BODY, message: "   " },
  ];

  for (const body of invalidCases) {
    const res = createMockRes();
    await handler({ method: "POST", body }, res);
    assert.equal(res.statusCode, 400);
    assert.equal(res.payload.success, false);
    assert.equal(res.payload.sheetSaved, false);
    assert.equal(res.payload.telegramNotified, false);
  }

  assert.equal(calls.length, 0);
});

test("returns 500 if GOOGLE_SCRIPT_URL is missing and does not notify Telegram", async () => {
  delete process.env.GOOGLE_SCRIPT_URL;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    throw new Error("Should not be called");
  };

  const res = createMockRes();
  await handler({ method: "POST", body: VALID_BODY }, res);

  assert.equal(res.statusCode, 500);
  assert.equal(res.payload.sheetSaved, false);
  assert.equal(res.payload.telegramNotified, false);
  assert.equal(calls.length, 0);
});

test("Scenario A: saves to Google Sheets and sends formatted plain-text Telegram message", async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    if (url === process.env.GOOGLE_SCRIPT_URL) {
      return new Response("Success", { status: 200 });
    }
    if (url === "https://api.telegram.org/bottest-bot-token/sendMessage") {
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const res = createMockRes();
  await handler({ method: "POST", body: VALID_BODY }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, {
    success: true,
    sheetSaved: true,
    telegramNotified: true,
    data: "Success",
  });

  assert.equal(calls.length, 2);

  // Verify Google Sheets request preserves exact endpoint, headers, and payload format
  assert.equal(calls[0].url, process.env.GOOGLE_SCRIPT_URL);
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[0].options.headers["Content-Type"], "text/plain;charset=utf-8");
  assert.equal(calls[0].options.body, JSON.stringify(VALID_BODY));

  // Verify Telegram request payload
  assert.equal(calls[1].url, "https://api.telegram.org/bottest-bot-token/sendMessage");
  const telegramPayload = JSON.parse(calls[1].options.body);
  assert.equal(telegramPayload.chat_id, "123456789");
  assert.equal(telegramPayload.parse_mode, undefined);
  assert.match(telegramPayload.text, /🚀 NEW PORTFOLIO CONTACT MESSAGE/);
  assert.match(telegramPayload.text, /👤 Name:\nAhmed Youssef/);
  assert.match(telegramPayload.text, /📧 Email:\nahmed@example\.com/);
  assert.match(telegramPayload.text, /📌 Subject:\nProject Inquiry/);
  assert.match(telegramPayload.text, /💬 Message:\nLine 1\nLine 2\nLine 3/);
  assert.match(telegramPayload.text, /🕒 Received At:\n.+/);
  assert.match(telegramPayload.text, /━━━━━━━━━━━━━━━━━━/);
  assert.match(telegramPayload.text, /📬 Source: Portfolio Contact Form/);
});

test("Scenario B1: Telegram HTTP error still returns sheetSaved=true and telegramNotified=false", async () => {
  globalThis.fetch = async (url) => {
    if (url === process.env.GOOGLE_SCRIPT_URL) {
      return new Response("OK", { status: 200 });
    }
    return new Response(
      JSON.stringify({ ok: false, description: "Bad Request: chat not found" }),
      { status: 400, headers: { "Content-Type": "application/json" } }
    );
  };

  const res = createMockRes();
  await handler({ method: "POST", body: VALID_BODY }, res);

  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.payload, {
    success: true,
    sheetSaved: true,
    telegramNotified: false,
    data: "OK",
  });
  assert.equal(JSON.stringify(res.payload).includes("test-bot-token"), false);
  assert.equal(JSON.stringify(res.payload).includes("chat not found"), false);
});

test("Scenario B2: Telegram HTTP 200 with ok=false returns telegramNotified=false", async () => {
  globalThis.fetch = async (url) => {
    if (url === process.env.GOOGLE_SCRIPT_URL) {
      return new Response("OK", { status: 200 });
    }
    return new Response(JSON.stringify({ ok: false, description: "Bot blocked" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const res = createMockRes();
  await handler({ method: "POST", body: VALID_BODY }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.sheetSaved, true);
  assert.equal(res.payload.telegramNotified, false);
});

test("Scenario B3: Telegram network throw still returns sheetSaved=true and telegramNotified=false", async () => {
  globalThis.fetch = async (url) => {
    if (url === process.env.GOOGLE_SCRIPT_URL) {
      return new Response("OK", { status: 200 });
    }
    throw new Error("Telegram unreachable");
  };

  const res = createMockRes();
  await handler({ method: "POST", body: VALID_BODY }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.sheetSaved, true);
  assert.equal(res.payload.telegramNotified, false);
});

test("Scenario B4: missing Telegram env vars returns sheetSaved=true and telegramNotified=false", async () => {
  delete process.env.TELEGRAM_BOT_TOKEN;
  delete process.env.TELEGRAM_CHAT_ID;

  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    return new Response("OK", { status: 200 });
  };

  const res = createMockRes();
  await handler({ method: "POST", body: VALID_BODY }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.sheetSaved, true);
  assert.equal(res.payload.telegramNotified, false);
  assert.equal(calls.length, 1);
});

test("Scenario C1: Google Sheets HTTP error prevents Telegram call", async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    return new Response("Server error", { status: 500 });
  };

  const res = createMockRes();
  await handler({ method: "POST", body: VALID_BODY }, res);

  assert.equal(res.statusCode, 502);
  assert.equal(res.payload.success, false);
  assert.equal(res.payload.sheetSaved, false);
  assert.equal(res.payload.telegramNotified, false);
  assert.equal(calls.length, 1);
});

test("Scenario C2: Google Sheets JSON error body prevents Telegram call", async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    return new Response(JSON.stringify({ result: "error", message: "Sheet locked" }), {
      status: 200,
    });
  };

  const res = createMockRes();
  await handler({ method: "POST", body: VALID_BODY }, res);

  assert.equal(res.statusCode, 502);
  assert.equal(res.payload.success, false);
  assert.equal(res.payload.sheetSaved, false);
  assert.equal(res.payload.telegramNotified, false);
  assert.equal(calls.length, 1);
});

test("Scenario C3: Google Sheets network failure prevents Telegram call", async () => {
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    throw new Error("Sheets down");
  };

  const res = createMockRes();
  await handler({ method: "POST", body: VALID_BODY }, res);

  assert.equal(res.statusCode, 500);
  assert.equal(res.payload.success, false);
  assert.equal(res.payload.sheetSaved, false);
  assert.equal(res.payload.telegramNotified, false);
  assert.equal(calls.length, 1);
});

test("truncates very long messages safely within Telegram 4096-char limit without breaking emojis", async () => {
  let telegramText = "";
  globalThis.fetch = async (url, options) => {
    if (url === process.env.GOOGLE_SCRIPT_URL) {
      return new Response("OK", { status: 200 });
    }
    telegramText = JSON.parse(options.body).text;
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  const longBody = {
    ...VALID_BODY,
    message: "A".repeat(3800) + "🚀".repeat(500),
  };

  const res = createMockRes();
  await handler({ method: "POST", body: longBody }, res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.payload.telegramNotified, true);
  assert.ok(telegramText.length <= 4096, `Expected <= 4096, got ${telegramText.length}`);
  assert.match(telegramText, /\.\.\. \[Message truncated\]/);
  // Ensure no lone high surrogate immediately before the truncation notice
  const idx = telegramText.indexOf("\n\n... [Message truncated]");
  assert.ok(idx > 0);
  const charBefore = telegramText.charCodeAt(idx - 1);
  assert.ok(!(charBefore >= 0xd800 && charBefore <= 0xdbff));
});

