import { adminActor } from "@/lib/admin";
import { ApiError, failure, ok } from "../../_route";
import { draftVersion, MAX_WORKBOOK_BYTES, validateWorkbook } from "@/lib/workbook-upload";
import { transaction } from "@/lib/db";
import { putPrivateFile } from "@/lib/private-storage";
import type { Manifest } from "@/lib/types";

const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
type UploadRow = { id: string; calculator_id: string; version: string; file_name: string; status: string; created_at: Date; notes: string; validation: unknown };
const uploadView = (row: UploadRow) => ({ id: row.id, version: row.version, fileName: row.file_name, status: row.status, createdAt: row.created_at, notes: row.notes, validation: row.validation });

export async function GET(request: Request) {
  try {
    const { db } = await adminActor(request);
    const [{ rows: calculators }, { rows: versions }, { rows: uploads }, { rows: preparations }] = await Promise.all([
      db.query("select id, name, current_version from public.calculators order by name"),
      db.query("select calculator_id, version, approved, created_at from public.calculator_versions order by created_at desc"),
      db.query<UploadRow>("select id, calculator_id, version, file_name, status, created_at, notes, validation from public.model_uploads order by created_at desc"),
      db.query("select upload_id, state, phase, candidate_version from public.model_preparations"),
    ]);
    return ok({ calculators: calculators.map((c) => ({
      id: c.id, name: c.name, currentVersion: c.current_version,
      versions: versions.filter((v) => v.calculator_id === c.id).map((v) => ({ version: v.version, approved: v.approved, createdAt: v.created_at })),
      uploads: uploads.filter((u) => u.calculator_id === c.id).map((u) => ({ ...uploadView(u), preparation: preparations.find((p) => p.upload_id === u.id) ?? null })),
    })) });
  } catch (e) { return failure(e); }
}

export async function POST(request: Request) {
  try {
    const { user, db } = await adminActor(request);
    const form = await request.formData();
    const calculatorId = String(form.get("calculatorId") ?? "").trim();
    const notes = String(form.get("notes") ?? "");
    const value = form.get("file");
    if (!calculatorId || notes.length > 1000 || !(value instanceof File)) throw new ApiError(400, "A calculator, workbook file, and valid notes are required.");
    if (value.size > MAX_WORKBOOK_BYTES || !value.name.toLowerCase().endsWith(".xlsx") || (value.type && value.type !== XLSX_MIME)) throw new ApiError(415, "Upload an XLSX workbook no larger than 20 MB.");
    const { rows: [calculator] } = await db.query<{ current_version: string | null; manifest: Manifest | null }>(
      `select c.current_version, v.manifest from public.calculators c
       left join public.calculator_versions v on v.calculator_id = c.id and v.version = c.current_version
       where c.id = $1`,
      [calculatorId],
    );
    if (!calculator) throw new ApiError(404, "Calculator not found.");
    if (!calculator.current_version || !calculator.manifest?.fields?.length) throw new ApiError(409, "The current calculator input mapping is unavailable. Please try again after model setup is complete.");
    const bytes = new Uint8Array(await value.arrayBuffer());
    const sha256 = Buffer.from(await crypto.subtle.digest("SHA-256", bytes)).toString("hex");
    const baseVersionName = calculator.current_version;
    let validation;
    try { validation = validateWorkbook(bytes, { ...calculator.manifest, fields: [] }); }
    catch (error) { throw new ApiError(422, error instanceof Error ? error.message : "The workbook could not be validated."); }
    const id = crypto.randomUUID();
    const version = draftVersion(id);
    const storagePath = `admin-uploads/${calculatorId}/${id}.xlsx`;
    const result = await transaction(async (client) => {
      const { rows: [row] } = await client.query<UploadRow>(
        `insert into public.model_uploads
           (id, calculator_id, version, base_version, storage_path, sha256, file_name, notes, validation, uploaded_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (calculator_id, sha256, base_version) do nothing
         returning id, version, file_name, status, created_at, notes, validation`,
        [id, calculatorId, version, baseVersionName, storagePath, sha256, value.name.slice(0, 255), notes, validation, user.id],
      );
      if (row) {
        await putPrivateFile({ bucket: "model-templates", key: storagePath, bytes, contentType: XLSX_MIME, sha256, client });
        return { upload: uploadView(row), duplicate: false };
      }
      const { rows: [existing] } = await client.query<UploadRow>(
        `select id, version, file_name, status, created_at, notes, validation from public.model_uploads
         where calculator_id = $1 and sha256 = $2 and base_version = $3`,
        [calculatorId, sha256, baseVersionName],
      );
      return { upload: uploadView(existing), duplicate: true };
    });
    return ok(result, result.duplicate ? 200 : 201);
  } catch (e) {
    return failure(e);
  }
}
