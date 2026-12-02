import "server-only";
import { NextResponse } from "next/server";
import { currentUser } from "./auth";
import { database } from "./db";
import type { Calculation, InputValues, Manifest } from "./types";
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function actor(request?: Request) {
  if (request && !["GET", "HEAD"].includes(request.method)) {
    const expected = new URL(process.env.APP_URL || "http://localhost:3000")
      .origin;
    if (request.headers.get("origin") !== expected)
      throw new ApiError(403, "Invalid request origin.");
  }
  const user = await currentUser(request);
  if (!user) throw new ApiError(401, "Please sign in.");
  return { user, db: database() };
}
export async function manifestFor(id: string, version?: string) {
  const { rows } = await database().query<{ manifest: Manifest; approved: boolean }>(
    `select v.manifest, v.approved from public.calculator_versions v
     join public.calculators c on c.id = v.calculator_id
     where c.id = $1 and v.version = coalesce($2, c.current_version)`,
    [id, version ?? null],
  );
  if (!rows[0]) throw new ApiError(404, "Calculator version not found.");
  return rows[0];
}

export async function saveCalculation(values: {
  userId: string;
  id: string;
  calculatorId: string;
  version: string;
  name: string;
  inputs: InputValues;
  revision?: number;
}) {
  try {
    const { rows } = await database().query<Calculation>(
      "select * from public.save_calculation($1, $2, $3, $4, $5, $6, $7)",
      [values.userId, values.id, values.calculatorId, values.version, values.name, values.inputs, values.revision ?? null],
    );
    return rows[0];
  } catch (error) {
    dbError(error instanceof Error ? error.message : "");
  }
}
export { publicManifest } from "./public-manifest";
export async function body(request: Request) {
  const text = await request.text();
  if (text.length > 200000) throw new ApiError(413, "Request too large.");
  try {
    return JSON.parse(text);
  } catch {
    throw new ApiError(400, "Invalid request.");
  }
}
export function dbError(message: string): never {
  const messages: Record<string, [number, string]> = {
    SUBSCRIPTION_REQUIRED: [402, "An active subscription is required."],
    REVISION_CONFLICT: [
      409,
      "This calculation changed in another window. Reload before saving.",
    ],
    NOT_FOUND: [404, "Calculation not found."],
    MODEL_REVIEW_REQUIRED: [
      409,
      "This calculator is awaiting model approval. Your inputs are saved.",
    ],
    RUN_IN_PROGRESS: [409, "You already have a calculation running."],
    IDEMPOTENCY_CONFLICT: [409, "This submission key has already been used."],
  };
  const found = Object.keys(messages).find((k) => message.includes(k));
  if (found) throw new ApiError(...messages[found]);
  throw new ApiError(500, "The request could not be completed.");
}
export function failure(error: unknown) {
  if (error instanceof ApiError)
    return NextResponse.json(
      { error: error.message },
      { status: error.status },
    );
  if (error instanceof Error && error.message === "bad")
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  if (error instanceof Error && error.message === "SERVICE_NOT_CONFIGURED")
    return NextResponse.json(
      { error: "Account services are not configured yet." },
      { status: 503 },
    );
  console.error(
    JSON.stringify({
      event: "request_failed",
      kind: error instanceof Error ? error.name : "unknown",
    }),
  );
  return NextResponse.json(
    { error: "Something went wrong. Please try again." },
    { status: 500 },
  );
}
