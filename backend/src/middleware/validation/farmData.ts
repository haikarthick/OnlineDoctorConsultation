import Joi from 'joi';

// ─── EN-04 farm data (migration 090, owner decisions 2026-12-08) ───
const langText = (max: number) => Joi.string().max(max).allow('', null).optional();
const texts = (max: number) => Joi.object({
  en: langText(max), hi: langText(max), kn: langText(max), ml: langText(max), ta: langText(max), te: langText(max),
});
const isoDate = Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/);

export const fodderEntrySchema = Joi.object({
  stateCode: Joi.number().integer().min(1).required(),
  month: Joi.number().integer().min(1).max(12).required(),
  action: Joi.string().valid('sow', 'buy').required(),
  ingredientId: Joi.string().uuid().required(),
  season: Joi.string().valid('kharif', 'rabi', 'zaid', 'other').optional().allow(null, ''),
  notes: texts(1000).required(),
  source: Joi.string().trim().min(3).max(300).required(),
});

export const districtAdviceSchema = Joi.object({
  stateCode: Joi.number().integer().min(1).required(),
  districtCode: Joi.number().integer().min(1).required(),
  speciesCodes: Joi.array().items(Joi.string().max(50)).max(40).optional(),
  titles: texts(200).required(),
  actions: texts(2000).required(),
  source: Joi.string().trim().min(3).max(300).required(),
  sourceDate: isoDate.required(),
  peopleRisk: Joi.boolean().optional(),
  validUntil: isoDate.required(),
});

export const districtAdviceUpdateSchema = Joi.object({
  speciesCodes: Joi.array().items(Joi.string().max(50)).max(40).optional(),
  titles: texts(200).optional(),
  actions: texts(2000).optional(),
  source: Joi.string().trim().min(3).max(300).optional(),
  sourceDate: isoDate.optional(),
  peopleRisk: Joi.boolean().optional(),
  validUntil: isoDate.optional(),
}).min(1);

/** What a device sends: its key (or the X-Device-Key header), the reading, and optionally its own clock. */
export const deviceReadingSchema = Joi.object({
  key: Joi.string().max(100).optional(),
  value: Joi.number().required(),
  recordedAt: Joi.alternatives(Joi.string().max(40), Joi.number()).optional().allow(null, ''),
  unit: Joi.string().max(20).optional(),
});
