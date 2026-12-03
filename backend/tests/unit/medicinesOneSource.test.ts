import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * WDR-064: what an animal was given is read from ONE place - the prescription lines and the farmer's own treatments, through
 * the withdrawal service. The AI copilot and the nutrition module must not keep a medicines list of their own.
 */
const SRC = path.resolve(__dirname, '../../src');
const read = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');
const walk = (dir: string, out: string[] = []): string[] => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
};

describe('medicines have one source', () => {
  it('the copilot reads the animal\'s medicines from prescriptions and the farmer\'s own treatments', () => {
    const src = read('services/AiCopilotService.ts');
    expect(src).toMatch(/FROM prescriptions p/);
    expect(src).toMatch(/FROM self_treatments s/);
  });

  it('the copilot and nutrition create no medicines table of their own', () => {
    const files = [path.join(SRC, 'services/AiCopilotService.ts'), ...walk(path.join(SRC, 'services/nutrition'))];
    const own = files.filter(f => /(FROM|INSERT INTO|UPDATE)\s+(animal_medicines|farm_medicines|medicine_list|medicines_given|animal_medications)\b/i.test(fs.readFileSync(f, 'utf8')));
    expect(own).toEqual([]);
  });

  it('the drug-pair table is reference knowledge only: it is matched against the names the caller sends', () => {
    const src = read('services/AiCopilotService.ts');
    expect(src).toMatch(/async checkDrugInteractions\(drugs: string\[\]\)/);
  });
});
