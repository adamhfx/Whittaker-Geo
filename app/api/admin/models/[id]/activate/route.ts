import { adminActor } from "@/lib/admin";
import { ApiError, failure, ok } from "../../../../_route";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const { db } = await adminActor(request);
    const { id: calculatorId } = await context.params;
    const body = await request.json();
    const version = typeof body?.version === "string" ? body.version : "";
    const expectedCurrentVersion =
      typeof body?.expectedCurrentVersion === "string"
        ? body.expectedCurrentVersion
        : "";
    if (!version || !expectedCurrentVersion || version.startsWith("upload-"))
      throw new ApiError(
        400,
        "A reviewed calculator version and expected current version are required.",
      );

    const { rows: [target] } = await db.query<{ approved: boolean; manifest: unknown }>(
      "select approved, manifest from public.calculator_versions where calculator_id = $1 and version = $2",
      [calculatorId, version],
    );
    if (!target?.approved)
      throw new ApiError(
        409,
        "That calculator version is not approved for activation.",
      );

    const manifest = target.manifest as Record<string, unknown> | null;
    if (
      !manifest ||
      manifest.id !== calculatorId ||
      manifest.version !== version ||
      typeof manifest.name !== "string" ||
      !manifest.name.trim() ||
      typeof manifest.description !== "string" ||
      !manifest.description.trim()
    )
      throw new ApiError(
        409,
        "That calculator version has invalid catalog metadata.",
      );

    const { rows: [calculator] } = await db.query(
      `update public.calculators c set current_version = $2, name = $4, description = $5
       where c.id = $1 and c.current_version = $3 and exists (
         select 1 from public.calculator_versions v where v.calculator_id = c.id and v.version = $2 and v.approved
       ) returning c.id, c.name, c.current_version`,
      [calculatorId, version, expectedCurrentVersion, manifest.name, manifest.description],
    );
    if (!calculator)
      throw new ApiError(
        409,
        "The calculator changed in another window. Reload and try again.",
      );

    return ok({
      calculator: {
        id: calculator.id,
        name: calculator.name,
        currentVersion: calculator.current_version,
      },
    });
  } catch (e) {
    return failure(e);
  }
}
