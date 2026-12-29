-- Promote only the reserved bootstrap identity. Normal registration requires
-- a valid email address and cannot claim the reserved username 'host@123'.
-- The role remains attached to this immutable username if the contact email changes.
UPDATE users
SET role='GLOBAL_SUPER_ADMIN'
WHERE lower(username)='host@123';
