// Neon's connection strings say sslmode=require. node-postgres 8 treats that
// as verify-full (full certificate check) but prints a SECURITY WARNING on
// every run, because pg 9 will switch to libpq's weaker meaning. Asking for
// verify-full explicitly keeps today's strict check and silences the warning.
export function pgConnectionString(url) {
  return url.replace(/([?&])sslmode=(?:require|prefer|verify-ca)(?=&|$)/, "$1sslmode=verify-full");
}
