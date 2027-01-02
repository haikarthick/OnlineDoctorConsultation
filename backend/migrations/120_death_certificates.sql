-- 120: a death certificate and a euthanasia certificate (VPR-133)
ALTER TABLE vet_certificates DROP CONSTRAINT IF EXISTS vet_certificates_certificate_type_check;
ALTER TABLE vet_certificates ADD CONSTRAINT vet_certificates_certificate_type_check CHECK (certificate_type IN (
    'health_certificate','fitness_to_travel','rabies_vaccination','vaccination_record',
    'pre_travel','sterilization','treatment','animal_injury','post_mortem',
    'breeding_soundness','pregnancy_diagnosis','infertility_evaluation',
    'fitness_for_sale','animal_valuation',
    'movement_permit','herd_health_certificate','slaughter_fitness','export_health_certificate',
    'death_certificate','euthanasia_certificate'
));
