import { actor, ApiError, failure, ok, owned } from "../../../_route";
import { getPrivateFile, headPrivateFile } from "@/lib/private-storage";
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { user, db } = await actor(request);
    const run = await owned(db, "runs", (await params).id, user.id);
    if (run.status !== "succeeded" || !run.export_path)
      throw new ApiError(404, "Export not available.");
    if (new URL(request.url).searchParams.get("file") !== "1") {
      if (!(await headPrivateFile("calculation-exports", run.export_path)))
        throw new ApiError(404, "Export not available.");
      return ok({ url: `/api/runs/${run.id}/download?file=1` });
    }
    const file = await getPrivateFile("calculation-exports", run.export_path);
    if (!file) throw new ApiError(404, "Export not available.");
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="geoflow-${run.id}.xlsx"`,
      },
    });
  } catch (e) {
    return failure(e);
  }
}
