-- 093: feed price near you needs 5 different farm owners by default (was 3). With exactly 3 the middle price is one
-- farm's own figure, so a farm's price could be read off. The admin may still set it as low as 3 (the server's floor).
-- Only the seeded value 3 is moved; any value an admin chose stays. Idempotent, never names a schema.
-- Mirrored at the end of docker/init.sql.
UPDATE system_settings SET value = '5', updated_at = NOW() WHERE key = 'farm.price.min_owners' AND value = '3';
UPDATE system_settings SET description = 'Feed price near you: how many different farm owners in the same district must have bought a feed before its middle price is shown. Default 5; never below 3, so no single farm''s price can be worked out.'
 WHERE key = 'farm.price.min_owners';
