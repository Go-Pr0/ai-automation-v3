/**
 * Settings Persistence Layer
 *
 * Manages conductor settings stored in .ai/settings.json.
 * Settings persist across sessions and can be modified via CLI.
 */

import path from "node:path";
import { readJson, writeJson, exists } from "../utils/fs.js";
import { aiDir } from "../config.js";
import {
  type AgentType,
  type ModelType,
  DEFAULT_AGENT_MODELS,
  isValidAgentType,
  isValidModelType,
} from "./agent-models.js";

/**
 * Settings file structure.
 */
export interface ConductorSettings {
  /** Override models for specific agent types */
  modelOverrides: Partial<Record<AgentType, ModelType>>;
  /** Settings version for future migrations */
  version: number;
}

const CURRENT_SETTINGS_VERSION = 1;

/**
 * Get the path to the settings file.
 */
export function settingsPath(projectDir: string): string {
  return path.join(aiDir(projectDir), "settings.json");
}

/**
 * Create default settings object.
 */
function createDefaultSettings(): ConductorSettings {
  return {
    modelOverrides: {},
    version: CURRENT_SETTINGS_VERSION,
  };
}

/**
 * Read settings from disk. Returns defaults if file doesn't exist.
 */
export async function readSettings(projectDir: string): Promise<ConductorSettings> {
  const filePath = settingsPath(projectDir);

  if (!(await exists(filePath))) {
    return createDefaultSettings();
  }

  try {
    const data = await readJson<ConductorSettings>(filePath);
    // Ensure version field exists
    if (!data.version) {
      data.version = CURRENT_SETTINGS_VERSION;
    }
    // Ensure modelOverrides exists
    if (!data.modelOverrides) {
      data.modelOverrides = {};
    }
    return data;
  } catch {
    // If file is corrupted, return defaults
    return createDefaultSettings();
  }
}

/**
 * Write settings to disk.
 */
export async function writeSettings(
  projectDir: string,
  settings: ConductorSettings,
): Promise<void> {
  const filePath = settingsPath(projectDir);
  await writeJson(filePath, settings);
}

/**
 * Get the model for a specific agent type.
 * Checks overrides first, then falls back to defaults.
 */
export async function getModelForAgent(
  projectDir: string,
  agentType: AgentType,
): Promise<ModelType> {
  const settings = await readSettings(projectDir);
  return settings.modelOverrides[agentType] ?? DEFAULT_AGENT_MODELS[agentType];
}

/**
 * Synchronous version for use in contexts where async isn't possible.
 * Uses cached settings or defaults. Prefer async version when possible.
 */
let cachedSettings: ConductorSettings | null = null;
let cachedProjectDir: string | null = null;

export function getModelForAgentSync(
  projectDir: string,
  agentType: AgentType,
): ModelType {
  // If we have cached settings for this project, use them
  if (cachedSettings && cachedProjectDir === projectDir) {
    return cachedSettings.modelOverrides[agentType] ?? DEFAULT_AGENT_MODELS[agentType];
  }
  // Otherwise return default (caller should use async version if they need overrides)
  return DEFAULT_AGENT_MODELS[agentType];
}

/**
 * Refresh the settings cache. Call this at startup or when settings change.
 */
export async function refreshSettingsCache(projectDir: string): Promise<void> {
  cachedSettings = await readSettings(projectDir);
  cachedProjectDir = projectDir;
}

/**
 * Update the model for a specific agent type.
 */
export async function updateModelForAgent(
  projectDir: string,
  agentType: AgentType,
  model: ModelType,
): Promise<void> {
  const settings = await readSettings(projectDir);

  // If setting to default, remove the override instead
  if (model === DEFAULT_AGENT_MODELS[agentType]) {
    delete settings.modelOverrides[agentType];
  } else {
    settings.modelOverrides[agentType] = model;
  }

  await writeSettings(projectDir, settings);

  // Update cache
  cachedSettings = settings;
  cachedProjectDir = projectDir;
}

/**
 * Reset a specific agent's model to default.
 */
export async function resetModelForAgent(
  projectDir: string,
  agentType: AgentType,
): Promise<void> {
  const settings = await readSettings(projectDir);
  delete settings.modelOverrides[agentType];
  await writeSettings(projectDir, settings);

  // Update cache
  cachedSettings = settings;
  cachedProjectDir = projectDir;
}

/**
 * Reset all model overrides to defaults.
 */
export async function resetAllModels(projectDir: string): Promise<void> {
  const settings = createDefaultSettings();
  await writeSettings(projectDir, settings);

  // Update cache
  cachedSettings = settings;
  cachedProjectDir = projectDir;
}

/**
 * Get all current model settings (defaults + overrides merged).
 */
export async function getAllModelSettings(
  projectDir: string,
): Promise<Record<AgentType, { model: ModelType; isOverride: boolean }>> {
  const settings = await readSettings(projectDir);
  const result: Record<AgentType, { model: ModelType; isOverride: boolean }> = {} as Record<AgentType, { model: ModelType; isOverride: boolean }>;

  for (const [agentType, defaultModel] of Object.entries(DEFAULT_AGENT_MODELS)) {
    const override = settings.modelOverrides[agentType as AgentType];
    result[agentType as AgentType] = {
      model: override ?? defaultModel,
      isOverride: override !== undefined,
    };
  }

  return result;
}

/**
 * Validate and parse agent type from string input.
 */
export function parseAgentType(input: string): AgentType | null {
  const normalized = input.toLowerCase().trim();
  return isValidAgentType(normalized) ? normalized : null;
}

/**
 * Validate and parse model type from string input.
 */
export function parseModelType(input: string): ModelType | null {
  const normalized = input.toLowerCase().trim();
  return isValidModelType(normalized) ? normalized : null;
}
