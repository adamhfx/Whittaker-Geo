import crypto from "node:crypto";
import { actor, failure, ok, owned } from "../../../_route";
import { saveCalculation } from "@/lib/server";
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { user, db } = await actor(request);
    const c = await owned(db, "calculations", (await params).id, user.id);
    const calculation = await saveCalculation({
      userId: user.id,
      id: crypto.randomUUID(),
      calculatorId: c.calculator_id,
      version: c.calculator_version,
      name: `${c.name} copy`.slice(0, 120),
      inputs: c.inputs,
    });
    return ok({ calculation }, 201);
  } catch (e) {
    return failure(e);
  }
}
