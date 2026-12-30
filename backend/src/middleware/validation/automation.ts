import Joi from 'joi';
import { uuid, requiredUuid, shortText, longText } from './core';

// ─── Tier 3: Report Builder ──────────────────────────────────
export const createReportTemplateSchema = Joi.object({
  enterpriseId: uuid.optional(),
  name: shortText().required(),
  description: longText(2000).optional().allow('', null),
  reportType: shortText(50).required(),
  config: Joi.object().optional(),
  columns: Joi.array().items(Joi.any()).optional(),
  filters: Joi.object().optional(),
  grouping: Joi.array().items(Joi.any()).optional(),
  isSystem: Joi.boolean().optional(),
});

export const updateReportTemplateSchema = Joi.object({
  name: shortText().optional(),
  description: longText(2000).optional().allow('', null),
  reportType: shortText(50).optional(),
  config: Joi.object().optional(),
  columns: Joi.array().items(Joi.any()).optional(),
  filters: Joi.object().optional(),
  grouping: Joi.array().items(Joi.any()).optional(),
}).min(1);

export const generateReportSchema = Joi.object({
  enterpriseId: requiredUuid,
  reportType: shortText(50).required(),
  parameters: Joi.object().optional(),
  templateId: uuid.optional(),
  name: shortText().optional(),
});

// ─── Tier 4: AI Copilot ──────────────────────────────────────
export const createChatSessionSchema = Joi.object({
  enterpriseId: uuid.optional(),
  animalId: uuid.optional(),
  title: shortText().optional().allow('', null),
  contextType: shortText(50).optional(),
});

export const sendChatMessageSchema = Joi.object({
  content: Joi.string().min(1).max(10000).required(),
});

export const checkDrugInteractionsSchema = Joi.object({
  drugs: Joi.array().items(Joi.string().max(200)).min(1).required(),
});

export const analyzeSymptomsSchema = Joi.object({
  symptoms: Joi.array().items(Joi.string().max(200)).min(1).required(),
  species: shortText(100).optional(),
});

// ─── Tier 4: Digital Twin ────────────────────────────────────
// A twin's state is built from the farm's records by the server (services/digitalTwin/snapshot.ts); a request can name and
// describe a twin but never supply its numbers, so modelData / currentState are not accepted.
const TWIN_TYPES = ['farm', 'herd', 'facility', 'supply_chain'];
export const createDigitalTwinSchema = Joi.object({
  name: shortText(200).required(),
  twinType: Joi.string().valid(...TWIN_TYPES).optional(),
  description: longText(2000).optional().allow('', null),
});

export const updateDigitalTwinSchema = Joi.object({
  name: shortText(200).optional(),
  twinType: Joi.string().valid(...TWIN_TYPES).optional(),
  description: longText(2000).optional().allow('', null),
}).min(1);

/** Every number a plan accepts, with the range a real farm can have. Anything else is dropped (stripUnknown). */
const planNumber = (min: number, max: number) => Joi.number().min(min).max(max).optional().allow(null);
const planWhole = (min: number, max: number) => Joi.number().integer().min(min).max(max).optional().allow(null);
export const runSimulationSchema = Joi.object({
  twinId: requiredUuid,
  name: shortText(200).required(),
  scenarioType: Joi.string().valid('disease_spread', 'resource_optimization', 'financial_forecast', 'capacity_planning').required(),
  parameters: Joi.object({
    animals: planWhole(1, 10000000),
    vaccinationRate: planNumber(0, 1),
    infectionRate: planNumber(0, 10),
    recoveryDays: planNumber(1, 365),
    simulationDays: planWhole(1, 365),
    initialInfected: planWhole(1, 10000000),
    workers: planWhole(1, 100000),
    maxAnimalsPerWorker: planNumber(0.1, 1000000),
    feedKgPerDay: planNumber(0, 100000000),
    feedStockKg: planNumber(0, 1000000000),
    monthlyRevenue: planNumber(0, 100000000000),
    monthlyCost: planNumber(0, 100000000000),
    growthRate: planNumber(-1, 1),
    costGrowthRate: planNumber(-1, 1),
    months: planWhole(1, 60),
    currentAnimals: planWhole(0, 10000000),
    maxCapacity: planWhole(1, 10000000),
    growthPerMonth: planNumber(-1000000, 1000000),
  }).optional(),
});

