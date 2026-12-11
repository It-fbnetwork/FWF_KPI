import "server-only";

import storeEmployeeCodes from "@/lib/data/store-employee-codes.json";
import { pgQuery } from "@/lib/postgres";

export type StoreEmployeeCodeRow = {
  code: string;
  name: string;
};

let schemaReady = false;
let lastSyncAt = 0;

export function normalizeEmployeeCode(value: string | null | undefined) {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

export function normalizePersonName(value: string | null | undefined) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function ensureEmployeeCodeSchemaReady() {
  if (schemaReady) return;
  await pgQuery(`alter table users add column if not exists employee_code text`);
  await pgQuery(`alter table people add column if not exists employee_code text`);
  await pgQuery(
    "create unique index if not exists idx_users_employee_code_unique on users (employee_code) where employee_code is not null and employee_code <> ''"
  );
  await pgQuery(
    "create index if not exists idx_people_employee_code on people (employee_code) where employee_code is not null and employee_code <> ''"
  );
  schemaReady = true;
}

function loadStoreEmployeeCodes(): StoreEmployeeCodeRow[] {
  return (storeEmployeeCodes as StoreEmployeeCodeRow[])
    .map((row) => ({
      code: normalizeEmployeeCode(row.code),
      name: String(row.name ?? "").trim(),
    }))
    .filter((row) => row.code && row.name);
}

/** Đồng bộ mã NV từ danh sách cửa hàng vào users/people theo tên (không ghi đè mã đã có). */
export async function syncStoreEmployeeCodes(options?: { force?: boolean }) {
  await ensureEmployeeCodeSchemaReady();
  const now = Date.now();
  if (!options?.force && now - lastSyncAt < 5 * 60_000) {
    return { updatedUsers: 0, updatedPeople: 0, skipped: true as const };
  }

  const catalog = loadStoreEmployeeCodes();
  const byName = new Map<string, string[]>();
  for (const row of catalog) {
    const key = normalizePersonName(row.name);
    if (!key) continue;
    const list = byName.get(key) ?? [];
    list.push(row.code);
    byName.set(key, list);
  }

  const [usersRes, peopleRes] = await Promise.all([
    pgQuery(`select id, name, employee_code from users`),
    pgQuery(`select id, name, employee_code from people`),
  ]);

  let updatedUsers = 0;
  let updatedPeople = 0;

  for (const row of usersRes.rows as Array<Record<string, unknown>>) {
    const existing = normalizeEmployeeCode(String(row.employee_code ?? ""));
    if (existing) continue;
    const key = normalizePersonName(String(row.name ?? ""));
    const codes = byName.get(key) ?? [];
    if (codes.length !== 1) continue;
    await pgQuery(`update users set employee_code = $2, updated_at = now() where id = $1`, [
      String(row.id),
      codes[0],
    ]);
    updatedUsers += 1;
  }

  for (const row of peopleRes.rows as Array<Record<string, unknown>>) {
    const existing = normalizeEmployeeCode(String(row.employee_code ?? ""));
    if (existing) continue;
    const key = normalizePersonName(String(row.name ?? ""));
    const codes = byName.get(key) ?? [];
    if (codes.length !== 1) continue;
    await pgQuery(`update people set employee_code = $2, updated_at = now() where id = $1`, [
      String(row.id),
      codes[0],
    ]);
    updatedPeople += 1;
  }

  lastSyncAt = now;
  return { updatedUsers, updatedPeople, skipped: false as const, catalogSize: catalog.length };
}

export async function lookupEmployeeCodeByName(name: string) {
  const key = normalizePersonName(name);
  if (!key) return undefined;
  const catalog = loadStoreEmployeeCodes();
  const matches = catalog.filter((row) => normalizePersonName(row.name) === key);
  if (matches.length === 1) return matches[0]?.code;
  return undefined;
}
