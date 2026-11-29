// Unit tests for the Delivered message's receipt PDF and its fallback to the
// plain text template. A fake sender stands in for Meta: `npm run test:unit`.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  sendWithReceiptFallback,
  type TemplateSend,
} from "../../src/modules/whatsapp/whatsapp.receiptFallback.js";
import { WaApiError } from "../../src/modules/whatsapp/whatsapp.client.js";
import { HttpError } from "../../src/utils/httpError.js";

const message = { templateName: "order_delivered", bodyParams: ["Rahul", "48203917", "Fashion Hub"] };
const receipt = { link: "https://example.test/receipt", filename: "Receipt-48203917.pdf" };
const RECEIPT = "order_delivered_receipt";

/** A fake Meta: answers each send in turn, recording what it was asked. */
function fakeMeta(...answers: (string | Error)[]) {
  const calls: TemplateSend[] = [];
  const sendOne = async (send: TemplateSend) => {
    calls.push(send);
    const answer = answers.shift();
    if (answer instanceof Error) throw answer;
    return { messages: [{ id: answer ?? "wamid.x" }] };
  };
  return { calls, sendOne };
}

test("receipt: approved template sends the PDF as the document header", async () => {
  const meta = fakeMeta("wamid.pdf");
  const sent = await sendWithReceiptFallback(message, receipt, RECEIPT, meta.sendOne);
  assert.equal(meta.calls.length, 1);
  assert.deepEqual(meta.calls[0], {
    templateName: RECEIPT,
    bodyParams: ["Rahul", "48203917", "Fashion Hub"],
    header: { type: "document", link: receipt.link, filename: receipt.filename },
  });
  assert.deepEqual(sent, { templateName: RECEIPT, wamid: "wamid.pdf", withReceipt: true, receiptError: null });
});

test("receipt: no receipt (template not approved) sends the plain message only", async () => {
  const meta = fakeMeta("wamid.plain");
  const sent = await sendWithReceiptFallback(message, null, RECEIPT, meta.sendOne);
  assert.equal(meta.calls.length, 1);
  assert.equal(meta.calls[0]?.templateName, "order_delivered");
  assert.equal(meta.calls[0]?.header, null);
  assert.equal(sent.withReceipt, false);
  assert.equal(sent.receiptError, null);
});

test("receipt: Meta 132001 (approved but not Active yet) falls back to the plain message", async () => {
  const meta = fakeMeta(
    new WaApiError(404, "Template name does not exist in the translation", 132001),
    "wamid.plain",
  );
  const sent = await sendWithReceiptFallback(message, receipt, RECEIPT, meta.sendOne);
  assert.deepEqual(
    meta.calls.map((c) => [c.templateName, c.header?.type ?? null]),
    [[RECEIPT, "document"], ["order_delivered", null]],
  );
  assert.equal(meta.calls[1]?.bodyParams, message.bodyParams);
  assert.equal(sent.templateName, "order_delivered");
  assert.equal(sent.wamid, "wamid.plain");
  assert.equal(sent.withReceipt, false);
  assert.match(sent.receiptError ?? "", /does not exist/);
});

test("receipt: our own pre-check refusal (422) also falls back", async () => {
  const meta = fakeMeta(new HttpError(422, 'Template "order_delivered_receipt" needs 3 values'), "wamid.plain");
  const sent = await sendWithReceiptFallback(message, receipt, RECEIPT, meta.sendOne);
  assert.equal(meta.calls.length, 2);
  assert.equal(sent.templateName, "order_delivered");
});

test("receipt: allowlist / opt-out / disabled refusals are NOT retried", async () => {
  for (const status of [403, 409, 503]) {
    const meta = fakeMeta(new HttpError(status, "refused"));
    await assert.rejects(sendWithReceiptFallback(message, receipt, RECEIPT, meta.sendOne), HttpError);
    assert.equal(meta.calls.length, 1, `status ${status} sent once`);
  }
});

test("receipt: when the plain fallback fails too, that error is thrown", async () => {
  const meta = fakeMeta(new WaApiError(400, "bad", 132001), new WaApiError(400, "also bad", 131000));
  await assert.rejects(
    sendWithReceiptFallback(message, receipt, RECEIPT, meta.sendOne),
    (e: unknown) => e instanceof WaApiError && e.code === 131000,
  );
  assert.equal(meta.calls.length, 2);
});
