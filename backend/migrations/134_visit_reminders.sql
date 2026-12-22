-- VPR-099: the next visit written on a clinic receipt is reminded the day before, like a vet's recheck, to the family number in
-- the family's language; when the person who brought the animal agreed at the desk, their number gets an SMS too (admin
-- template, sent only while SMS is switched on).
ALTER TABLE clinic_visits ADD COLUMN IF NOT EXISTS remind_brought_by BOOLEAN NOT NULL DEFAULT false;
INSERT INTO system_settings (key, value, category, description) VALUES
  ('sms.template.clinic_recheck.id',   '', 'sms', 'DLT-approved template / MSG91 flow id for the day-before reminder sent to the person who brought the animal.'),
  ('sms.template.clinic_recheck.text', 'Reminder from {clinic}: {name} is due back tomorrow, {date}. Please bring {name} or call the clinic.', 'sms', 'Message text (Twilio) - must match the DLT-approved template. Variables: {clinic}, {name}, {date}.')
ON CONFLICT (key) DO NOTHING;
