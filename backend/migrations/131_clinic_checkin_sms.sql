-- VPR-043: the family number is told by SMS too when a clinic desk checks an animal in ("Not you?"), once the admin has
-- SMS switched on and this template approved (DLT). The text is the admin's to change in Admin -> SMS Settings.
INSERT INTO system_settings (key, value, category, description) VALUES
  ('sms.template.clinic_check_in.id',   '', 'sms', 'DLT-approved template / MSG91 flow id for the message that tells a family their animal was checked in at a clinic.'),
  ('sms.template.clinic_check_in.text', '{name} was checked in at {clinic} today. Not you? Open WayToVet: {link}', 'sms', 'Message text (Twilio) - must match the DLT-approved template. Variables: {name}, {clinic}, {link}.')
ON CONFLICT (key) DO NOTHING;
