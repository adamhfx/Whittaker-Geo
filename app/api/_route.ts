import { NextResponse } from "next/server";
import {
  actor,
  failure,
  dbError,
  body,
  ApiError,
  manifestFor,
} from "@/lib/server";
import { validateInputs } from "@/lib/validation";
import type { Pool } from "pg";
import type { Calculation, Run } from "@/lib/types";
export { actor, failure, dbError, body, ApiError, manifestFor, validateInputs };
export function ok(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}
type OwnedRows = {
  calculations: Calculation & { user_id: string };
  runs: Run & { calculator_id: string; user_id: string; export_path: string | null };
};

export async function owned<K extends keyof OwnedRows>(db: Pool, table: K, id: string, uid: string) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
    throw new ApiError(404, "Not found.");
  const relation = table === "calculations" ? "public.calculations" : "public.runs";
  const { rows } = await db.query<OwnedRows[K]>(
    `select * from ${relation} where id = $1 and user_id = $2`,
    [id, uid],
  );
  if (!rows[0]) throw new ApiError(404, "Not found.");
  return rows[0];
}
