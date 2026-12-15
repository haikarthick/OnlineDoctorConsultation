-- 088: photo body-condition suggestion and learned risk scores, both off until an admin turns them on (NUT-064).
INSERT INTO system_settings (key, value, category, description)
VALUES ('nutrition.photo_bcs.enabled', 'false', 'nutrition',
        'Suggest a body condition score from a photo. Turn on only after testing accuracy. Needs the AI key used for scan analysis; the photo is sent to that service after the person agrees and is not stored.'),
       ('nutrition.risk_ml.enabled', 'false', 'nutrition',
        'Learned early-warning scores. Not built yet: needs recorded outcomes and an offline evaluation first.')
ON CONFLICT (key) DO NOTHING;
INSERT INTO system_settings (key, value, category, description)
VALUES ('nutrition.vet_summary.enabled', 'false', 'nutrition',
        'AI-written feeding summary for the vet. Turn on only after testing accuracy. Needs an AI key; the animal''s feeding records, without names, are sent when the vet asks.')
ON CONFLICT (key) DO NOTHING;
INSERT INTO system_settings (key, value, category, description)
VALUES ('farm.feed_draft.enabled', 'false', 'farm',
        'Scan a feed label or speak to fill the daily feed entry. Turn on only after testing accuracy in each language. Needs an AI key; the photo or voice note is sent after the person agrees and is not stored.')
ON CONFLICT (key) DO NOTHING;
