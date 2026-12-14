import {
  actor,
  body,
  failure,
  manifestFor,
  ok,
  owned,
  validateInputs,
} from "../../_route";
import { saveCalculation } from "@/lib/server";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { user, db } = await actor(request);
    const c = await owned(db, "calculations", (await params).id, user.id);
    const { rows: runs } = await db.query(
      `select id, calculation_id, calculator_version, calculation_revision, status,
         inputs, result, created_at, finished_at, error_code from public.runs
       where calculation_id = $1 and user_id = $2 order by created_at desc`,
      [c.id, user.id],
    );
    return ok({ calculation: c, runs });
  } catch (e) {
    return failure(e);
  }
}
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { user, db } = await actor(request);
    const b = await body(request);
    const c = await owned(db, "calculations", (await params).id, user.id);
    if (
      typeof b?.name !== "string" ||
      b.name.length < 1 ||
      b.name.length > 120 ||
      !b.inputs ||
      !Number.isInteger(b.revision)
    )
      throw new Error("bad");
    const { manifest } = await manifestFor(
      c.calculator_id,
      c.calculator_version,
    );
    if (validateInputs(b.inputs, manifest, false).length)
      throw new Error("bad");
    const calculation = await saveCalculation({
      userId: user.id,
      id: c.id,
      calculatorId: c.calculator_id,
      version: c.calculator_version,
      name: b.name,
      inputs: b.inputs,
      revision: b.revision,
    });
    return ok({ calculation });
  } catch (e) {
    return failure(e);
  }
}
