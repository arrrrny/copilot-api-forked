import { Hono } from "hono"

import type { Model } from "~/services/copilot/get-models"

import { state } from "~/lib/state"
import { cacheModels } from "~/lib/utils"

export const apiJsonRoutes = new Hono()

/**
 * models.dev-compatible /api.json endpoint for Kimi Code custom registries.
 *
 * Import with:
 *   kimi provider add http://localhost:4141/api.json --api-key <token>
 *
 * Kimi Code parses a registry entry as
 * `{ id, name, api, type, models: { [key]: model }, env?, search_url?,
 *    feedback_url? }` and validates `type` against
 * `anthropic | openai | openai_responses | google-genai | kimi`. Per model it
 * reads `id`, `name`, `limit.context`, `limit.output`, `tool_call`,
 * `reasoning`, `support_efforts`, `default_effort` and
 * `modalities.input/output` (unknown models.dev fields are ignored).
 *
 * Two properties matter for the import to produce working aliases:
 *
 * 1. The advertised `id` must be the id this server routes on. Chat
 *    completions match `state.models.data[].id` exactly, so the upstream
 *    model id is what gets published — never a decorated variant.
 * 2. A provider's `type` decides the endpoint Kimi calls for every model
 *    under it, while Copilot gates models per endpoint through
 *    `supported_endpoints`. Two providers are published and the model sets
 *    are a partition, so no alias is listed twice and none can only fail:
 *    chat-capable models under the `openai` provider, Responses-capable
 *    models under `openai_responses`.
 */

const CHAT_COMPLETIONS_ENDPOINT = "/chat/completions"
const RESPONSES_ENDPOINTS = ["/responses", "ws:/responses"]

const DEFAULT_REASONING_EFFORTS = ["low", "medium", "high"]

const declaredEndpoints = (model: Model): Array<string> =>
  model.supported_endpoints ?? []

const servesResponses = (model: Model): boolean =>
  declaredEndpoints(model).some((endpoint) =>
    RESPONSES_ENDPOINTS.includes(endpoint),
  )

/**
 * Models that declare no endpoints predate the field; assume chat works.
 *
 * A declared Responses endpoint makes the model Responses-first for this
 * account even when it also lists `/chat/completions`: `mai-code-2` and
 * `mai-code-2-flash` answer `no model endpoints available given user
 * constraints` (`no_available_model_endpoints`) on chat while serving
 * `/v1/responses` normally. Such a model belongs to the Responses provider,
 * where it works, rather than to the chat provider, where it cannot.
 */
const servesChatCompletions = (model: Model): boolean => {
  const endpoints = declaredEndpoints(model)
  if (endpoints.length === 0) {
    return true
  }
  return (
    endpoints.includes(CHAT_COMPLETIONS_ENDPOINT) && !servesResponses(model)
  )
}

const toRegistryModel = (model: Model): Record<string, unknown> => {
  const { capabilities } = model
  const limits = capabilities.limits
  const supports = capabilities.supports ?? {}

  const context = limits?.max_context_window_tokens ?? 0
  const output = limits?.max_output_tokens ?? 0
  const prompt = limits?.max_prompt_tokens ?? 0

  const reasoningEfforts: Array<string> = supports.reasoning_effort ?? []

  const hasReasoning =
    reasoningEfforts.length > 0
    || capabilities.family === "o3"
    || capabilities.family === "o4"

  const modalities: { input: Array<string>; output: Array<string> } = {
    input: ["text"],
    output: ["text"],
  }
  if (supports.vision) {
    modalities.input.push("image")
  }

  const entry: Record<string, unknown> = {
    id: model.id,
    name: model.name,
    description: `${model.name} via GitHub Copilot`,
    family: capabilities.family,
    attachment: !!supports.vision,
    reasoning: hasReasoning,
    tool_call: supports.tool_calls ?? false,
    structured_output: supports.structured_outputs ?? false,
    temperature: true,
    modalities,
    open_weights: false,
  }

  // Kimi Code reads these two; models.dev consumers ignore them.
  if (reasoningEfforts.length > 0) {
    entry.support_efforts = reasoningEfforts
    entry.default_effort =
      reasoningEfforts.includes("medium") ? "medium" : reasoningEfforts[0]
    entry.reasoning_options = [{ type: "effort", values: reasoningEfforts }]
  } else if (hasReasoning) {
    entry.reasoning_options = [
      { type: "effort", values: DEFAULT_REASONING_EFFORTS },
    ]
  }

  const limit: Record<string, number> = {}
  if (context > 0) limit.context = context
  if (output > 0) limit.output = output
  // models.dev reports the effective prompt budget separately from the
  // window when the provider reserves room for output.
  if (prompt > 0 && prompt < context) limit.input = prompt
  if (Object.keys(limit).length > 0) entry.limit = limit

  return entry
}

const toModelMap = (models: Array<Model>): Record<string, unknown> =>
  Object.fromEntries(models.map((model) => [model.id, toRegistryModel(model)]))

const buildCatalog = (origin: string): Record<string, unknown> => {
  const catalog: Record<string, unknown> = {}
  const models = (state.models?.data ?? []).filter(
    (model) => model.capabilities.type !== "embeddings",
  )

  const chatModels = models.filter((model) => servesChatCompletions(model))
  if (chatModels.length > 0) {
    catalog["github-copilot"] = {
      id: "github-copilot",
      name: "GitHub Copilot",
      api: `${origin}/v1`,
      type: "openai",
      npm: "@ai-sdk/openai-compatible",
      doc: "https://docs.github.com/en/copilot",
      models: toModelMap(chatModels),
    }
  }

  const responsesModels = models.filter((model) => servesResponses(model))
  if (responsesModels.length > 0) {
    catalog["github-copilot-responses"] = {
      id: "github-copilot-responses",
      name: "GitHub Copilot (Responses)",
      api: `${origin}/v1`,
      type: "openai_responses",
      npm: "@ai-sdk/openai",
      doc: "https://docs.github.com/en/copilot",
      models: toModelMap(responsesModels),
    }
  }

  return catalog
}

const serveCatalog = async (requestUrl: string): Promise<Response> => {
  if (!state.models) {
    await cacheModels()
  }

  const url = new URL(requestUrl)
  return Response.json(buildCatalog(url.origin))
}

// Served at both "/" and "/api.json": Kimi Code fetches the URL as given, and
// a bare-host registry URL lands here too.
apiJsonRoutes.get("/", async (c) => {
  try {
    return await serveCatalog(c.req.url)
  } catch (error) {
    console.error("[api.json] Error building catalog:", error)
    return c.json({ error: "Failed to build catalog" }, 500)
  }
})

export { serveCatalog }
