import database from '../utils/database';
import { CodedError } from '../utils/errors';

export interface NoteTemplateInput {
  name: string;
  subjective?: string | null;
  objective?: string | null;
  assessment?: string | null;
  plan?: string | null;
}

const COLUMNS = `id, name, subjective, objective, assessment, plan, updated_at AS "updatedAt"`;

/**
 * VPR-130: a vet's own consultation note templates. Each vet sees and changes only their own; saving a template
 * under a name the vet already uses replaces it, so a second tap never makes a copy.
 */
class VetNoteTemplateService {
  async list(vetId: string): Promise<any[]> {
    const r = await database.query(`SELECT ${COLUMNS} FROM vet_note_templates WHERE vet_id = $1 ORDER BY name`, [vetId]);
    return r.rows;
  }

  async save(vetId: string, input: NoteTemplateInput): Promise<any> {
    const r = await database.query(
      `INSERT INTO vet_note_templates (vet_id, name, subjective, objective, assessment, plan)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (vet_id, name) DO UPDATE
         SET subjective = EXCLUDED.subjective, objective = EXCLUDED.objective,
             assessment = EXCLUDED.assessment, plan = EXCLUDED.plan, updated_at = NOW()
       RETURNING ${COLUMNS}`,
      [vetId, input.name.trim(), input.subjective || null, input.objective || null, input.assessment || null, input.plan || null]
    );
    return r.rows[0];
  }

  /** Another vet's template and one that does not exist get the same answer. */
  async remove(vetId: string, id: string): Promise<void> {
    const r = await database.query('DELETE FROM vet_note_templates WHERE id = $1 AND vet_id = $2', [id, vetId]);
    if (!r.rowCount) {
      throw new CodedError(404, 'MD_NOTE_TEMPLATE_NOT_FOUND', 'We could not find that note template among yours. It may already be deleted; your list shows the ones you have.');
    }
  }
}

export default new VetNoteTemplateService();
