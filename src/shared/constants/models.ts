// Import directly from file to avoid pulling in server-side dependencies via index.js
export {
  PROVIDER_MODELS,
  getProviderModels,
  getDefaultModel,
  isValidModel as isValidModelCore,
  findModelName,
  getModelTargetFormat,
  PROVIDER_ID_TO_ALIAS,
  getModelsByProviderId,
} from "@omniroute/open-sse/config/providerModels.ts";

import {
  AI_PROVIDERS,
  isAnthropicCompatibleProvider,
  isOpenAICompatibleProvider,
} from "./providers";
import { PROVIDER_MODELS as MODELS } from "@omniroute/open-sse/config/providerModels.ts";

// Providers that accept any model (passthrough)
const PASSTHROUGH_PROVIDERS = new Set(
  Object.entries(AI_PROVIDERS)
    .filter(([, p]) => (p as any).passthroughModels)
    .flatMap(([key, provider]) => {
      const alias = (provider as { alias?: unknown }).alias;
      return typeof alias === "string" && alias.length > 0 ? [key, alias] : [key];
    })
);

// Wrap isValidModel with passthrough providers
export function isValidModel(aliasOrId: string, modelId: string) {
  if (isOpenAICompatibleProvider(aliasOrId)) return true;
  if (isAnthropicCompatibleProvider(aliasOrId)) return true;
  if (PASSTHROUGH_PROVIDERS.has(aliasOrId)) return true;
  const models = MODELS[aliasOrId];
  if (!models) return false;
  return models.some((m) => m.id === modelId);
}

type LegacyAIModel = { provider: string; model: string; name: string };

let legacyAIModels: LegacyAIModel[] | null = null;

export function getAIModels(): LegacyAIModel[] {
  if (!legacyAIModels) {
    legacyAIModels = Object.entries(MODELS).flatMap(([alias, models]) =>
      models.map((model) => ({ provider: alias, model: model.id, name: model.name }))
    );
  }
  return legacyAIModels;
}

// Keep the legacy array API without building the full catalog during module import.
export const AI_MODELS: LegacyAIModel[] = new Proxy([] as LegacyAIModel[], {
  get(_target, property) {
    const models = getAIModels();
    const value = Reflect.get(models, property, models);
    return typeof value === "function" ? value.bind(models) : value;
  },
  has(_target, property) {
    return property in getAIModels();
  },
  ownKeys() {
    return Reflect.ownKeys(getAIModels());
  },
  getOwnPropertyDescriptor(target, property) {
    if (property === "length") {
      return { ...Reflect.getOwnPropertyDescriptor(target, property), value: getAIModels().length };
    }
    const descriptor = Reflect.getOwnPropertyDescriptor(getAIModels(), property);
    return descriptor ? { ...descriptor, configurable: true } : undefined;
  },
  set(_target, property, value) {
    return Reflect.set(getAIModels(), property, value);
  },
  deleteProperty(_target, property) {
    return Reflect.deleteProperty(getAIModels(), property);
  },
});
