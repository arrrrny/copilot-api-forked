import { afterEach, beforeEach, expect, test } from "bun:test"

import type { Model } from "../src/services/copilot/get-models"

import { findEndpointModel, stripContextSuffix } from "../src/lib/models"
import { state } from "../src/lib/state"

const model = (id: string): Model =>
  ({
    id,
    name: id,
    object: "model",
    vendor: "copilot",
    version: "1",
    preview: false,
    model_picker_enabled: true,
    capabilities: {
      family: id,
      object: "capabilities",
      tokenizer: "o200k_base",
      type: "chat",
      limits: { max_context_window_tokens: 1_000_000 },
      supports: {},
    },
  }) as Model

beforeEach(() => {
  state.models = {
    object: "list",
    data: [model("claude-haiku-5.5"), model("gpt-6-luna")],
  }
})

afterEach(() => {
  state.models = undefined
})

test("stripContextSuffix drops the [1m] marker only", () => {
  expect(stripContextSuffix("claude-haiku-5-5[1m]")).toBe("claude-haiku-5-5")
  expect(stripContextSuffix("claude-haiku-5.5")).toBe("claude-haiku-5.5")
  expect(stripContextSuffix("gpt-6-luna")).toBe("gpt-6-luna")
})

test("upstream ids resolve to themselves", () => {
  expect(findEndpointModel("claude-haiku-5.5")?.id).toBe("claude-haiku-5.5")
  expect(findEndpointModel("gpt-6-luna")?.id).toBe("gpt-6-luna")
})

test("hyphenated Claude ids resolve to the upstream id", () => {
  expect(findEndpointModel("claude-haiku-5-5")?.id).toBe("claude-haiku-5.5")
})

test("the [1m] context marker resolves to the upstream id", () => {
  expect(findEndpointModel("claude-haiku-5-5[1m]")?.id).toBe("claude-haiku-5.5")
  expect(findEndpointModel("claude-haiku-5.5[1m]")?.id).toBe("claude-haiku-5.5")
})

test("unknown ids do not resolve", () => {
  expect(findEndpointModel("nope-9000")).toBeUndefined()
})
