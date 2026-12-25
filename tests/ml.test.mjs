import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const models = JSON.parse(readFileSync(new URL("../ml/models.json", import.meta.url), "utf8"));
const metrics = JSON.parse(readFileSync(new URL("../ml/metrics.json", import.meta.url), "utf8"));

test("ticket model reports accuracy, precision, recall, and F1", () => {
  assert.ok(metrics.ticket.accuracy > 0.7);
  assert.ok(metrics.ticket.macro_f1 > 0.7);
  for (const label of ["Low", "Medium", "High"]) {
    assert.ok(metrics.ticket.classes[label].precision >= 0);
    assert.ok(metrics.ticket.classes[label].recall >= 0);
    assert.ok(metrics.ticket.classes[label].f1 >= 0);
  }
  assert.equal(metrics.ticket.class_weight, "balanced");
});

test("risk model is a trained ridge scorer, not a random classifier", () => {
  assert.equal(models.client_risk.kind, "ridge-regression");
  assert.equal(models.client_risk.coef.length, 4);
  assert.ok(metrics.client_risk.mae < 0.05);
  assert.match(metrics.client_risk.note, /not a live-market predictor/);
});
