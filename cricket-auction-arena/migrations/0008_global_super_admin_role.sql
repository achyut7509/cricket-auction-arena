-- Promote only the reserved bootstrap identity. No other host/admin account gains global access.
UPDATE users SET role='GLOBAL_SUPER_ADMIN' WHERE username='host@123' AND email='host@local.invalid';
