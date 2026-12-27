import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { test } from "node:test";
import { cleanTemplateParam, createMockSender } from "../src/lib/whatsapp/client";
import { extractInboundTexts, verifySignature, verifyWebhookChallenge } from "../src/lib/whatsapp/webhook";

test("verify-token handshake returns the challenge only for the right token", () => {
  const ok = new URLSearchParams({ "hub.mode": "subscribe", "hub.verify_token": "my-token", "hub.challenge": "12345" });
  assert.equal(verifyWebhookChallenge(ok, "my-token"), "12345");
  assert.equal(verifyWebhookChallenge(ok, "other-token"), null);
  assert.equal(verifyWebhookChallenge(ok, undefined), null);
  const badMode = new URLSearchParams({ "hub.mode": "unsubscribe", "hub.verify_token": "my-token", "hub.challenge": "1" });
  assert.equal(verifyWebhookChallenge(badMode, "my-token"), null);
});

test("X-Hub-Signature-256 is verified against the raw body", () => {
  const body = JSON.stringify({ hello: "world" });
  const secret = "test-app-secret";
  const sig = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(verifySignature(body, sig, secret), true);
  assert.equal(verifySignature(body + " ", sig, secret), false);
  assert.equal(verifySignature(body, sig, "wrong-secret"), false);
  assert.equal(verifySignature(body, null, secret), false);
  assert.equal(verifySignature(body, "sha256=xyz", secret), false);
});

const payload = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "123",
      changes: [
        {
          field: "messages",
          value: {
            messaging_product: "whatsapp",
            messages: [
              { from: "919876543210", id: "wamid.A", timestamp: "1", type: "text", text: { body: "meeting kab hai?" } },
              { from: "919876543210", id: "wamid.B", timestamp: "1", type: "image", image: { id: "x" } },
              { from: "919876543210", id: "wamid.C", timestamp: "1", type: "button", button: { text: "Reschedule" } },
            ],
            statuses: [{ id: "wamid.S", status: "delivered" }],
          },
        },
      ],
    },
  ],
};

test("inbound text and button messages are extracted with E.164 numbers; others ignored", () => {
  const out = extractInboundTexts(payload);
  assert.deepEqual(out, [
    { from: "+919876543210", text: "meeting kab hai?", providerMessageId: "wamid.A" },
    { from: "+919876543210", text: "Reschedule", providerMessageId: "wamid.C" },
  ]);
  assert.deepEqual(extractInboundTexts({ object: "page", entry: [] }), []);
  assert.deepEqual(extractInboundTexts("garbage"), []);
});

test("mock sender never calls the network and validates E.164 recipients", async () => {
  const sender = createMockSender();
  const result = await sender.sendText({ to: "+919876543210", text: "hi" });
  assert.equal(result.mock, true);
  await assert.rejects(sender.sendText({ to: "9876543210", text: "hi" }));
});

test("template parameters are cleaned the way Meta requires", () => {
  assert.equal(cleanTemplateParam("a\nb\tc"), "a b c");
  assert.equal(cleanTemplateParam("a     b"), "a   b");
  assert.equal(cleanTemplateParam("   "), "-");
});
