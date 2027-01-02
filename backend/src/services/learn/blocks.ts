import Joi from 'joi';

/**
 * A Learn post body is an ordered list of TYPED blocks, never HTML (BLG-028, BLG-155): the server checks every block here,
 * React and the server renderer escape every string, so nothing a writer types can run in a reader's browser.
 *
 * Media (images, galleries, videos) must be files uploaded to waytovet (BLG-032, owner 2027-01-02: nobody is sent to another
 * site); LearnPostService checks each address against uploaded_files. Links may go to http(s) sites or to an address on
 * waytovet ("/vets", "/learn/...").
 */

export const LANGS = ['en', 'hi', 'kn', 'ml', 'ta', 'te'] as const;
export type Lang = typeof LANGS[number];
export const POST_TYPES = ['article', 'guide', 'how_to', 'photo_story', 'video', 'story'] as const;
export const AUDIENCES = ['farmer', 'pet_parent', 'professional', 'everyone'] as const;
export const DATA_SOURCES = ['vaccine_schedule', 'withdrawal', 'breed_facts', 'nutrition', 'district_price'] as const;
/** Words no post, category or topic address may take: they are Learn's own pages (/learn/search, /learn/desk ...). */
export const RESERVED_SLUGS = ['category', 'animals', 'search', 'archive', 'desk', 'saved', 'write', 'policy', 'new', 'admin'];

const blockId = Joi.string().pattern(/^[a-zA-Z0-9_-]{1,40}$/).required();
const text = (max: number) => Joi.string().trim().max(max);
/** An internal address ("/vets") or an http(s) link. No javascript:, data: or other schemes. */
export const LINK_RE = /^(\/(?![/\\])[^\s\\]*|https?:\/\/[^\s]+)$/i;
/** A file address the way storage gives it: an https address (Cloudinary) or this server's /uploads path. */
export const MEDIA_RE = /^(https?:\/\/[^\s]+|\/uploads\/[^\s]+)$/i;

const span = Joi.object({
  text: text(2000).allow('').required(),
  bold: Joi.boolean(),
  italic: Joi.boolean(),
  href: Joi.string().trim().max(500).pattern(LINK_RE),
});
const media = Joi.string().trim().max(600).pattern(MEDIA_RE);
const image = Joi.object({
  url: media.required(),
  alt: text(200).allow(''),
  caption: text(300).allow(''),
  decorative: Joi.boolean(),
  width: Joi.number().integer().min(1).max(20000),
  height: Joi.number().integer().min(1).max(20000),
});

const blockSchemas: Record<string, Joi.ObjectSchema> = {
  paragraph: Joi.object({ id: blockId, type: Joi.string().valid('paragraph').required(), spans: Joi.array().items(span).min(1).max(200).required() }),
  heading: Joi.object({ id: blockId, type: Joi.string().valid('heading').required(), level: Joi.number().valid(2, 3).required(), text: text(200).required() }),
  list: Joi.object({ id: blockId, type: Joi.string().valid('list').required(), ordered: Joi.boolean().default(false), items: Joi.array().items(text(600).min(1)).min(1).max(60).required() }),
  image: Joi.object({ id: blockId, type: Joi.string().valid('image').required() }).concat(image),
  gallery: Joi.object({ id: blockId, type: Joi.string().valid('gallery').required(), images: Joi.array().items(image).min(2).max(20).required() }),
  video: Joi.object({
    id: blockId, type: Joi.string().valid('video').required(), url: media.required(), poster: media.allow(''),
    durationSeconds: Joi.number().integer().min(0).max(24 * 3600), caption: text(300).allow(''),
    chapters: Joi.array().items(Joi.object({ at: Joi.number().integer().min(0).required(), title: text(120).min(1).required() })).max(40),
  }),
  step: Joi.object({ id: blockId, type: Joi.string().valid('step').required(), title: text(160).min(1).required(), text: text(2000).allow(''), image: image.allow(null) }),
  callout: Joi.object({ id: blockId, type: Joi.string().valid('callout').required(), kind: Joi.string().valid('see_vet', 'tip', 'warning').required(), text: text(1000).min(1).required() }),
  table: Joi.object({ id: blockId, type: Joi.string().valid('table').required(), header: Joi.boolean().default(true), rows: Joi.array().items(Joi.array().items(text(300).allow('')).min(1).max(8)).min(1).max(40).required() }),
  quote: Joi.object({ id: blockId, type: Joi.string().valid('quote').required(), text: text(1000).min(1).required(), cite: text(160).allow('') }),
  data: Joi.object({ id: blockId, type: Joi.string().valid('data').required(), source: Joi.string().valid(...DATA_SOURCES).required(), params: Joi.object().pattern(/^[a-zA-Z]{1,30}$/, Joi.alternatives(Joi.string().max(80), Joi.number())).max(6).default({}) }),
  tool: Joi.object({ id: blockId, type: Joi.string().valid('tool').required(), tool: Joi.string().pattern(/^[a-z0-9-]{2,40}$/).required() }),
  link_card: Joi.object({ id: blockId, type: Joi.string().valid('link_card').required(), kind: Joi.string().valid('post', 'vet_directory', 'listing_search').required(), ref: text(200).allow(''), label: text(160).allow('') }),
};
export const BLOCK_TYPES = Object.keys(blockSchemas);

export interface Block { id: string; type: string; [k: string]: any }

/** Checks every block; returns the cleaned list or the first problem, said in words, with the block's position. */
export function validateBlocks(body: unknown): { value: Block[] } | { error: string; index: number } {
  if (!Array.isArray(body)) return { error: 'The post body must be a list of parts.', index: -1 };
  if (body.length > 300) return { error: 'A post can have at most 300 parts. Split it into a series.', index: 300 };
  const out: Block[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < body.length; i++) {
    const b = body[i] as any;
    const schema = b && typeof b === 'object' ? blockSchemas[String(b.type)] : undefined;
    if (!schema) return { error: `Part ${i + 1} is of a kind Learn does not know.`, index: i };
    const { value, error } = schema.validate(b, { stripUnknown: true, abortEarly: true });
    if (error) return { error: `Part ${i + 1} (${b.type}): ${error.message.replace(/"/g, '')}.`, index: i };
    if (seen.has(value.id)) return { error: `Part ${i + 1} repeats the id of another part.`, index: i };
    seen.add(value.id);
    out.push(value);
  }
  return { value: out };
}

export const sourceSchema = Joi.array().items(Joi.object({
  title: text(200).min(1).required(),
  publisher: text(120).allow(''),
  url: Joi.string().trim().max(500).pattern(/^https?:\/\/[^\s]+$/i).allow(''),
  year: Joi.number().integer().min(1900).max(2100).allow(null),
})).max(30);

/** Every piece of text a reader can see, in order: used for search, reading time, the health check and translation. */
export function blockTexts(blocks: Block[]): string[] {
  const t: string[] = [];
  for (const b of blocks) {
    switch (b.type) {
      case 'paragraph': t.push((b.spans || []).map((s: any) => s.text).join('')); break;
      case 'heading': case 'quote': case 'callout': t.push(b.text || ''); if (b.cite) t.push(b.cite); break;
      case 'list': t.push(...(b.items || [])); break;
      case 'image': if (b.alt) t.push(b.alt); if (b.caption) t.push(b.caption); break;
      case 'gallery': for (const im of b.images || []) { if (im.alt) t.push(im.alt); if (im.caption) t.push(im.caption); } break;
      case 'video': if (b.caption) t.push(b.caption); for (const c of b.chapters || []) t.push(c.title); break;
      case 'step': t.push(b.title || '', b.text || ''); if (b.image?.alt) t.push(b.image.alt); break;
      case 'table': for (const r of b.rows || []) t.push(r.join(' ')); break;
      case 'link_card': if (b.label) t.push(b.label); break;
      default: break;
    }
  }
  return t.filter(Boolean);
}

/** Every media address in the body and the cover: each must be a file uploaded to waytovet. */
export function mediaUrls(blocks: Block[], cover?: string | null): string[] {
  const u: string[] = [];
  if (cover) u.push(cover);
  for (const b of blocks) {
    if (b.type === 'image') u.push(b.url);
    if (b.type === 'gallery') for (const im of b.images || []) u.push(im.url);
    if (b.type === 'video') { u.push(b.url); if (b.poster) u.push(b.poster); }
    if (b.type === 'step' && b.image?.url) u.push(b.image.url);
  }
  return Array.from(new Set(u.filter(Boolean)));
}

/** Images that need alt text before review (BLG-029): every image not marked decorative, gallery photos always. */
export function imagesMissingAlt(blocks: Block[], cover: string | null | undefined, coverAlt: string | null | undefined): string[] {
  const miss: string[] = [];
  if (cover && !String(coverAlt || '').trim()) miss.push('cover');
  for (const b of blocks) {
    if (b.type === 'image' && !b.decorative && !String(b.alt || '').trim()) miss.push(b.id);
    if (b.type === 'gallery' && (b.images || []).some((im: any) => !String(im.alt || '').trim())) miss.push(b.id);
    if (b.type === 'step' && b.image?.url && !String(b.image.alt || '').trim()) miss.push(b.id);
  }
  return miss;
}

/** Words a reader reads per minute, by script: Indic scripts carry more per word (admin can tune later, BLG-141). */
const WPM: Record<Lang, number> = { en: 200, hi: 170, kn: 150, ml: 140, ta: 150, te: 150 };
export function readingMinutes(blocks: Block[], lang: Lang, title = '', summary = ''): number {
  const words = [title, summary, ...blockTexts(blocks)].join(' ').split(/\s+/).filter(Boolean).length;
  const media = blocks.reduce((n, b) => n + (b.type === 'gallery' ? (b.images || []).length : b.type === 'image' ? 1 : 0), 0);
  const video = blocks.reduce((s, b) => s + (b.type === 'video' ? Number(b.durationSeconds || 0) : 0), 0);
  return Math.max(1, Math.round(words / (WPM[lang] || 180) + media * 0.1 + video / 60));
}

/** Indian-script digits (Devanagari, Kannada, Malayalam, Tamil, Telugu) read as 0-9, so a number is the same number in any script. */
export function asciiDigits(s: string): string {
  return s.normalize('NFKC').replace(/[\u0966-\u096F\u0CE6-\u0CEF\u0D66-\u0D6F\u0BE6-\u0BEF\u0C66-\u0C6F]/g, ch => String((ch.charCodeAt(0) - 6) & 0xF));
}

/** A unit word after a number, in the six languages, brought to one name. Unknown words are no unit (the number still counts). */
const UNITS: Array<[RegExp, string]> = [
  [/^(?:ml|mls|millilitres?|milliliters?|मि\.?\s?ली\.?|मिलीलीटर|ಮಿ\.?\s?ಲೀ\.?|ಮಿಲಿ|മി\.?\s?ലി\.?|മില്ലി|மி\.?\s?லி\.?|மில்லி|మి\.?\s?లీ\.?|మిల్లీ)/i, 'ml'],
  [/^(?:l|ltr|litres?|liters?|लीटर|ಲೀಟರ್|ലിറ്റർ|லிட்டர்|లీటర్)/i, 'l'],
  [/^(?:mg|milligrams?|मि\.?\s?ग्रा\.?|मिलीग्राम|ಮಿ\.?\s?ಗ್ರಾ|മി\.?\s?ഗ്രാ|மி\.?\s?கி|மில்லிகிராம்|మి\.?\s?గ్రా)/i, 'mg'],
  [/^(?:mcg|µg|micrograms?)/i, 'mcg'],
  [/^(?:kg|kgs|kilos?|kilograms?|किलो|ಕೆಜಿ|ಕಿಲೋ|കിലോ|കി\.?\s?ഗ്രാ|கிலோ|కిలో|కేజీ)/i, 'kg'],
  [/^(?:g|gm|gms|grams?|ग्राम|ಗ್ರಾಂ|ഗ്രാം|கிராம்|గ్రాములు|గ్రాము)/i, 'g'],
  [/^(?:iu|units?)/i, 'iu'],
  [/^(?:%|percent|प्रतिशत|ಶೇ|ശതമാനം|சதவீதம்|శాతం)/i, '%'],
  [/^(?:ppm)/i, 'ppm'],
  [/^(?:days?|दिन|ದಿನ|ദിവസ|நாள்|நாட்கள|நாட்களுக்கு|రోజు|రోజులు)/i, 'day'],
  [/^(?:hours?|hrs?|घंटे|घंटा|ಗಂಟೆ|മണിക്കൂ|மணி|గంట)/i, 'hour'],
  [/^(?:weeks?|सप्ताह|हफ्ते|ವಾರ|ആഴ്ച|வாரம்|వారా)/i, 'week'],
  [/^(?:months?|महीने|महीना|ತಿಂಗಳು|മാസ|மாத|నెల)/i, 'month'],
  [/^(?:times?|बार|ಬಾರಿ|തവണ|முறை|సార్లు)/i, 'times'],
  [/^(?:tablets?|tabs?|गोली|गोलियां|ಮಾತ್ರೆ|ഗുളിക|மாத்திரை|మాత్ర)/i, 'tablet'],
];

/** Each number with the unit written after it ("5 ml", "3 days"), Indian digits read as 0-9, Indian grouping (1,00,000) kept whole. */
export function numbersWithUnits(text: string): string[] {
  const t = asciiDigits(text);
  const out: string[] = [];
  const re = /(\d{1,3}(?:,\d{2,3})+(?!\d)|\d+(?:[.,]\d+)?)\s*/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(t))) {
    const raw = m[1];
    const n = /^\d{1,3}(?:,\d{2,3})+$/.test(raw) ? raw.replace(/,/g, '') : raw.replace(',', '.');
    const rest = t.slice(re.lastIndex, re.lastIndex + 24);
    const unit = UNITS.find(([u]) => u.test(rest))?.[1] || '';
    out.push(unit ? `${Number(n)} ${unit}` : String(Number(n)));
  }
  return out.sort();
}

/** The numbers (doses, days, dates, counts) of all texts, with units: used to compare an original with its translation (BLG-026). */
export function numbersIn(texts: string[]): string[] {
  return texts.flatMap(numbersWithUnits).sort();
}

/** A translation keeps every number of its original text, each with the same unit (a swapped dose and day count, or ml turned into
 *  litres, does not match). A unit the checker does not know on one side only counts as no unit, so plain wording never holds a page. */
export function sameNumbers(original: string, translation: string): boolean {
  const a = numbersWithUnits(original);
  const b = numbersWithUnits(translation);
  if (a.length !== b.length) return false;
  const bare = (x: string) => x.split(' ')[0];
  const left = [...b];
  for (const x of a) {
    let i = left.indexOf(x);
    if (i < 0 && !x.includes(' ')) i = left.findIndex(y => bare(y) === x);
    if (i < 0 && x.includes(' ')) i = left.findIndex(y => y === bare(x));
    if (i < 0) return false;
    left.splice(i, 1);
  }
  return true;
}

/** A slug from a title: Latin letters, digits and hyphens; Indic titles are spelled out in Latin letters (BLG-111). */
export function slugify(title: string): string {
  const latin = transliterate(title.normalize('NFKC')).toLowerCase();
  const s = latin.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90).replace(/-+$/g, '');
  return s.length >= 3 ? s : '';
}

// A small, readable transliteration for slugs only (the title itself keeps its script). Covers the six scripts' letters and vowel signs.
const INDIC: Record<string, string> = {};
function addScript(base: number, consonants: string[], vowels: string[], signs: string[]): void {
  // vowels: independent vowels starting at base+0x05; consonants at base+0x15; signs at base+0x3E
  vowels.forEach((v, i) => { if (v) INDIC[String.fromCharCode(base + 0x05 + i)] = v; });
  consonants.forEach((c, i) => { if (c) INDIC[String.fromCharCode(base + 0x15 + i)] = c; });
  signs.forEach((s, i) => { if (s !== undefined) INDIC[String.fromCharCode(base + 0x3e + i)] = s; });
  INDIC[String.fromCharCode(base + 0x4d)] = '\u0000'; // virama: drops the inherent a
  INDIC[String.fromCharCode(base + 0x02)] = 'n'; // anusvara
  INDIC[String.fromCharCode(base + 0x03)] = 'h'; // visarga
  for (let d = 0; d < 10; d++) INDIC[String.fromCharCode(base + 0x66 + d)] = String(d);
}
const V = ['a', 'aa', 'i', 'ii', 'u', 'uu', 'ri', '', '', 'e', 'e', 'ai', '', 'o', 'o', 'au'];
const C = ['ka', 'kha', 'ga', 'gha', 'nga', 'cha', 'chha', 'ja', 'jha', 'nya', 'ta', 'tha', 'da', 'dha', 'na', 'ta', 'tha', 'da', 'dha', 'na', 'na',
  'pa', 'pha', 'ba', 'bha', 'ma', 'ya', 'ra', 'ra', 'la', 'la', 'zha', 'va', 'sha', 'sha', 'sa', 'ha'];
const S = ['aa', 'i', 'ii', 'u', 'uu', 'ri', 'ri', '', 'e', 'e', 'ai', '', 'o', 'o', 'au'];
[0x0900, 0x0c80, 0x0d00, 0x0b80, 0x0c00].forEach(b => addScript(b, C, V, S));
function transliterate(s: string): string {
  let out = '';
  for (const ch of s) {
    const t = INDIC[ch];
    if (t === undefined) { out += ch; continue; }
    if (t === '\u0000') { out = out.replace(/a$/, ''); continue; }
    // a vowel sign replaces the consonant's inherent "a"
    const code = ch.charCodeAt(0) & 0x7f; // each script block is 0x80 wide and starts on a 0x80 boundary
    if (code >= 0x3e && code <= 0x4c) { out = out.replace(/a$/, '') + t; continue; }
    out += t;
  }
  return out;
}

/** Words that make a post health content (BLG-040) beyond its category: a dose, or words of medicine, disease and care in six languages.
 *  English words match whole words only ("treat" a dog, "4G" phones and "cattle" for a Cat tag never count). Vet to confirm the lists. */
const HEALTH_WORDS_EN = [
  'dose', 'doses', 'dosage', 'mg/kg', 'ml/kg', 'injection', 'injections', 'inject', 'injected', 'antibiotic', 'antibiotics', 'vaccine', 'vaccines',
  'vaccinate', 'vaccinated', 'vaccination', 'deworm', 'deworming', 'dewormer', 'wormer', 'drench', 'drenching', 'anthelmintic', 'albendazole',
  'fenbendazole', 'ivermectin', 'oxytocin', 'hormone', 'hormones', 'tablet', 'tablets', 'bolus', 'syrup', 'ointment', 'medicine', 'medicines',
  'medication', 'drug', 'drugs', 'treatment', 'disease', 'diseases', 'infection', 'infected', 'mastitis', 'fever', 'withdrawal', 'prescription',
  'tick', 'ticks', 'mite', 'mites', 'lice', 'flea', 'fleas', 'mange', 'pour-on', 'dystocia', 'retained placenta', 'prolapse', 'milk fever',
  'bloat', 'tympany', 'scour', 'scours', 'diarrhoea', 'diarrhea', 'acidosis', 'impaction', 'calcium', 'electrolyte', 'ors', 'wound', 'wounds',
  'maggot', 'maggots', 'bleeding', 'surgery', 'castration', 'dehorning', 'debeaking', 'euthanasia', 'snake bite', 'poison', 'poisoning',
  'toxic', 'xylitol', 'paracetamol', 'urea poisoning', 'ranikhet', 'newcastle', 'gumboro', 'coccidiosis', "marek's", 'fowl pox', 'swine fever',
  'ppr', 'enterotoxaemia', 'white spot', 'gill rot', 'formalin', 'potassium permanganate', 'rabies', 'brucellosis', 'anthrax', 'bird flu',
];
const HEALTH_WORDS_INDIC = [
  // Hindi
  'दवा', 'दवाई', 'खुराक', 'इंजेक्शन', 'टीका', 'बीमारी', 'रोग', 'इलाज', 'एंटीबायोटिक', 'कृमि', 'पेट के कीड़े', 'किलनी', 'चिचड़ी', 'जूँ',
  'थनैला', 'बुखार', 'दस्त', 'अफरा', 'खुरपका', 'मुँहपका', 'गलघोंटू', 'लंगड़ी', 'गोली', 'सुई', 'घाव', 'ज़हर', 'जहर',
  // Kannada
  'ಔಷಧ', 'ಲಸಿಕೆ', 'ರೋಗ', 'ಚಿಕಿತ್ಸೆ', 'ಚುಚ್ಚುಮದ್ದು', 'ಜ್ವರ', 'ಭೇದಿ', 'ಜಂತು', 'ಉಣ್ಣೆ', 'ಕೆಚ್ಚಲು ಬಾವು', 'ಮಾತ್ರೆ', 'ಗಾಯ', 'ವಿಷ', 'ಕಾಲುಬಾಯಿ',
  // Malayalam
  'മരുന്ന്', 'വാക്സിൻ', 'രോഗ', 'ചികിത്സ', 'കുത്തിവയ്പ്', 'പനി', 'വയറിളക്ക', 'വിര', 'പട്ടുണ്ണി', 'അകിടുവീക്ക', 'ഗുളിക', 'മുറിവ്', 'വിഷ', 'കുളമ്പുരോഗ',
  // Tamil
  'மருந்து', 'தடுப்பூசி', 'நோய்', 'சிகிச்சை', 'ஊசி', 'காய்ச்சல்', 'வயிற்றுப்போக்கு', 'குடற்புழு', 'உண்ணி', 'வயிறு உப்புசம்', 'கோமாரி',
  'மடிநோய்', 'மாத்திரை', 'புண்', 'விஷம்',
  // Telugu
  'మందు', 'టీకా', 'వ్యాధి', 'చికిత్స', 'ఇంజెక్షన్', 'జ్వరం', 'విరేచనాలు', 'నట్టలు', 'పిడుదులు', 'పొదుగు వాపు', 'గాలికుంటు', 'మాత్ర', 'గాయం', 'విషం',
];
// A dose: a number (any script) with a medicine unit. Bare "g" and "cc" are left out ("4G phones", "55 g eggs", "150cc bike").
const DOSE_RE = /\d+(?:[.,]\d+)?\s*(?:mg|ml|mcg|µg|iu|mg\/kg|ml\/kg|मि\.?\s?ली|मि\.?\s?ग्रा|ಮಿ\.?\s?ಲೀ|ಮಿ\.?\s?ಗ್ರಾ|മി\.?\s?ലി|മി\.?\s?ഗ്രാ|மி\.?\s?லி|மி\.?\s?கி|మి\.?\s?లీ|మి\.?\s?గ్రా)(?![a-z])/i;
const escapeRe = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const EN_RE = new RegExp(`(?<![a-z])(?:${HEALTH_WORDS_EN.map(escapeRe).join('|')})(?![a-z])`, 'i');
/** Whole-word match for Latin names, substring for Indian scripts (their words take endings). */
function mentions(all: string, name: string): boolean {
  const n = name.trim().toLowerCase();
  if (n.length < 3) return false;
  return /[a-z]/.test(n) ? new RegExp(`(?<![a-z])${escapeRe(n)}(?![a-z])`, 'i').test(all) : all.includes(n);
}
/** Which word makes this a health post, or null (the editor shows it so a writer knows why). */
export function healthReason(texts: string[], extraNames: string[] = []): string | null {
  const all = asciiDigits(texts.join(' \n ')).toLowerCase();
  const dose = all.match(DOSE_RE); if (dose) return dose[0].trim();
  const en = all.match(EN_RE); if (en) return en[0];
  const indic = HEALTH_WORDS_INDIC.find(w => all.includes(w.toLowerCase())); if (indic) return indic;
  return extraNames.find(n => n && mentions(all, n)) || null;
}
/** Which of these names the texts mention (whole words for Latin names). */
export function namesIn(texts: string[], names: string[]): string[] {
  const all = asciiDigits(texts.join(' \n ')).toLowerCase();
  return names.filter(n => n && mentions(all, n));
}
export function looksLikeHealth(texts: string[], extraNames: string[] = []): boolean {
  return healthReason(texts, extraNames) !== null;
}
