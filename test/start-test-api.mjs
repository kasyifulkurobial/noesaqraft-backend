// Starts the built API against an isolated test database. DATABASE_URL and PORT come from the environment when set.
process.env.DATABASE_URL = process.env.DATABASE_URL || 'postgresql://postgres:postgres@127.0.0.1:5432/nusa_erp_test?schema=public';
if (!/_test\b|_test\?/.test(process.env.DATABASE_URL)) {
  throw new Error('start-test-api.mjs refuses to start: DATABASE_URL must point to an isolated *_test database.');
}
process.env.PORT = process.env.PORT || '4100';
process.env.NODE_ENV = 'test';
await import('../dist/main.js');
