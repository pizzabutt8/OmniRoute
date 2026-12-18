import test from "node:test";
import assert from "node:assert/strict";

const { AI_MODELS, getAIModels } = await import("../../src/shared/constants/models.ts");

test("legacy AI_MODELS remains array-compatible with the lazy model catalog", () => {
  const models = getAIModels();

  assert.ok(Array.isArray(AI_MODELS));
  assert.equal(AI_MODELS.length, models.length);
  assert.deepEqual(Array.from(AI_MODELS).slice(0, 10), models.slice(0, 10));
  assert.equal(AI_MODELS.map((model) => model.provider).length, models.length);
  assert.deepEqual(Object.keys(AI_MODELS).slice(0, 10), Object.keys(models).slice(0, 10));
});
