import { afterEach, beforeEach, expect, test } from "bun:test"

import type { Model } from "../src/services/copilot/get-models"

import { apiJsonRoutes } from "../src/routes/api-json/route"
import { state } from "../src/lib/state"

const model = (id: string, overrides: Partial<Model> = {}): Model =>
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
      limits: { max_context_window_tokens: 200_000, max_output_tokens: 64_000 },
      supports: { tool_calls: true },
    },
    ...overrides,
  }) as Model

const setModels = (models: Array<Model>) => {
  state.models = { data: models, object: "list" }
}

const readCatalog = async () => {
  // src/server.ts mounts this sub-app at /api.json, so it serves "/".
  const response = await apiJsonRoutes.request("http://127.0.0.1:4141/")
  expect(response.status).toBe(200)
  return (await response.json()) as Record<string, RegistryProvider>
}

interface RegistryProvider {
  id: string
  name: string
  api: string
  type: string
  env?: Array<string>
  models: Record<string, RegistryModel>
}

interface RegistryModel {
  id: string
  name: string
  limit?: { context?: number; output?: number; input?: number }
  tool_call?: boolean
  reasoning?: boolean
  support_efforts?: Array<string>
  default_effort?: string
  modalities?: { input?: Array<string>; output?: Array<string> }
}

beforeEach(() => {
  state.models = undefined
})

afterEach(() => {
  state.models = undefined
})

test("provider entry carries every field Kimi Code requires", async () => {
  setModels([model("claude-haiku-5.5")])

  const catalog = await readCatalog()
  const provider = catalog["github-copilot"]

  expect(provider).toBeDefined()
  expect(provider.id).toBe("github-copilot")
  expect(provider.name.length).toBeGreaterThan(0)
  expect(provider.api).toBe("http://127.0.0.1:4141/v1")
  expect([
    "anthropic",
    "openai",
    "openai_responses",
    "google-genai",
    "kimi",
  ]).toContain(provider.type)
  // `env` is surfaced by Kimi as a credential hint; the gateway's own Copilot
  // token is not a client-supplied env var, so it must not be advertised.
  expect(provider.env).toBeUndefined()
})

test("advertised model ids are the ids the server routes on", async () => {
  setModels([
    model("claude-haiku-5.5", {
      capabilities: {
        family: "claude-haiku-5.5",
        object: "capabilities",
        tokenizer: "o200k_base",
        type: "chat",
        limits: {
          max_context_window_tokens: 1_000_000,
          max_output_tokens: 64_000,
          max_prompt_tokens: 936_000,
        },
        supports: { tool_calls: true, vision: true },
      },
    }),
  ])

  const catalog = await readCatalog()
  const ids = Object.keys(catalog["github-copilot"].models)

  expect(ids).toEqual(["claude-haiku-5.5"])
  expect(ids.every((id) => !id.includes("[1m]"))).toBe(true)
  // The upstream id is what Copilot accepts; a hyphenated Claude id 404s.
  expect(ids).not.toContain("claude-haiku-5-5")

  const entry = catalog["github-copilot"].models["claude-haiku-5.5"]
  expect(entry.id).toBe("claude-haiku-5.5")
  expect(entry.limit).toEqual({
    context: 1_000_000,
    output: 64_000,
    input: 936_000,
  })
  expect(entry.modalities?.input).toContain("image")
})

test("partitions models across one provider per endpoint family", async () => {
  setModels([
    model("chat-only", { supported_endpoints: ["/chat/completions"] }),
    model("responses-only", { supported_endpoints: ["/responses"] }),
    // `mai-code-2` shape: chat is declared but refused for this account with
    // `no_available_model_endpoints`, while /v1/responses serves it.
    model("both", { supported_endpoints: ["/chat/completions", "/responses"] }),
    model("legacy-undeclared"),
  ])

  const catalog = await readCatalog()

  expect(Object.keys(catalog).toSorted()).toEqual([
    "github-copilot",
    "github-copilot-responses",
  ])
  expect(catalog["github-copilot"].type).toBe("openai")
  expect(catalog["github-copilot-responses"].type).toBe("openai_responses")
  expect(catalog["github-copilot-responses"].api).toBe(
    "http://127.0.0.1:4141/v1",
  )

  // The sets are a partition: no alias is published twice, and none sits under
  // a provider whose endpoint Copilot refuses for it.
  expect(Object.keys(catalog["github-copilot"].models).toSorted()).toEqual([
    "chat-only",
    "legacy-undeclared",
  ])
  expect(
    Object.keys(catalog["github-copilot-responses"].models).toSorted(),
  ).toEqual(["both", "responses-only"])
})

test("embeddings models and empty endpoint families are omitted", async () => {
  setModels([
    model("text-embedding-3-small", {
      capabilities: {
        family: "text-embedding-3-small",
        object: "capabilities",
        tokenizer: "o200k_base",
        type: "embeddings",
        limits: {},
        supports: {},
      },
    }),
    model("chat-only", { supported_endpoints: ["/chat/completions"] }),
  ])

  const catalog = await readCatalog()

  expect(Object.keys(catalog)).toEqual(["github-copilot"])
  expect(Object.keys(catalog["github-copilot"].models)).toEqual(["chat-only"])
})

test("reasoning models expose efforts Kimi Code can select", async () => {
  setModels([
    model("reasoner", {
      capabilities: {
        family: "claude-haiku-5.5",
        object: "capabilities",
        tokenizer: "o200k_base",
        type: "chat",
        limits: { max_context_window_tokens: 200_000 },
        supports: {
          tool_calls: true,
          reasoning_effort: ["low", "medium", "high", "xhigh"],
        },
      },
    }),
  ])

  const entry = (await readCatalog())["github-copilot"].models["reasoner"]

  expect(entry.reasoning).toBe(true)
  expect(entry.support_efforts).toEqual(["low", "medium", "high", "xhigh"])
  expect(entry.default_effort).toBe("medium")
})
