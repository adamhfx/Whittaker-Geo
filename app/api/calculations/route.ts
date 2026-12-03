import crypto from "node:crypto";
import {
  actor,
  ApiError,
  body,
  failure,
  manifestFor,
  ok,
  validateInputs,
} from "../_route";
import { saveCalculation } from "@/lib/server";
export async function POST(request: Request) {
  try {
    const { user } = await actor(request);
    const b = await body(request);
    if (
      typeof b?.name !== "string" ||
      b.name.length < 1 ||
      b.name.length > 120 ||
      typeof b?.calculatorId !== "string" ||
      !b?.inputs ||
      typeof b.inputs !== "object"
    )
      throw new Error("bad");
    const version = typeof b.version === "string" ? b.version : undefined;
    const { manifest } = await manifestFor(b.calculatorId);
    // New projects start on the active release. Existing projects and their
    // duplicates keep their explicit version through their separate routes.
    if (version && version !== manifest.version)
      throw new ApiError(
        409,
        "A newer model is available. Review the model update in your draft before saving.",
      );
    const v = validateInputs(b.inputs, manifest, false);
    if (v.length) throw new Error("bad");
    const calculation = await saveCalculation({
      userId: user.id,
      id: crypto.randomUUID(),
      calculatorId: b.calculatorId,
      version: manifest.version,
      name: b.name,
      inputs: b.inputs,
    });
    return ok({ calculation }, 201);
  } catch (e) {
    return failure(e);
  }
}
