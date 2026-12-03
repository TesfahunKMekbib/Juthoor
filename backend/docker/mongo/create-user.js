/* global db -- provided by mongosh */
// Runs once, in the mongo image's first-start init (mongosh). Creates the service's own database user with readWrite on
// ITS database only (plan section 7: per-DB Mongo users). Credentials come from the container's environment.
const dbName = process.env.APP_DB;
const user = process.env.APP_DB_USER;
const pwd = process.env.APP_DB_PASSWORD;
if (!dbName || !user || !pwd) throw new Error('APP_DB, APP_DB_USER and APP_DB_PASSWORD are required');
for (const [name, value] of [['APP_DB_PASSWORD', pwd], ['MONGO_INITDB_ROOT_PASSWORD', process.env.MONGO_INITDB_ROOT_PASSWORD ?? '']]) {
  // The password is part of a connection string: only lowercase hex (openssl rand -hex 24), 32+ characters.
  if (!/^[0-9a-f]{32,}$/.test(value)) throw new Error(`${name} must be at least 32 lowercase hex characters`);
}
db.getSiblingDB(dbName).createUser({ user, pwd, roles: [{ role: 'readWrite', db: dbName }] });
