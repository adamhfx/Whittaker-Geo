import "server-only";
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { database } from "./db";

export const PRIVATE_FILE_MAX_BYTES = 20 * 1024 * 1024;
export const PRIVATE_FILE_CONTENT_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
export const PRIVATE_FILE_BUCKETS = [
  "model-templates",
  "calculation-exports",
] as const;

export type PrivateFileBucket = (typeof PRIVATE_FILE_BUCKETS)[number];
export type PrivateFileMetadata = {
  bucket: PrivateFileBucket;
  key: string;
  sizeBytes: number;
  sha256: string;
  contentType: string;
};
export type PrivateFile = PrivateFileMetadata & { bytes: Buffer };

export class PrivateFileError extends Error {
  constructor(message: string, readonly code: string) {
    super(message);
    this.name = "PrivateFileError";
  }
}

type FileWrite = {
  bucket: PrivateFileBucket;
  key: string;
  bytes: Buffer | Uint8Array;
  contentType?: string;
  sha256?: string;
  client?: PoolClient;
};

function validateBucket(bucket: string): asserts bucket is PrivateFileBucket {
  if (!(PRIVATE_FILE_BUCKETS as readonly string[]).includes(bucket)) {
    throw new PrivateFileError("Unsupported private file bucket.", "INVALID_BUCKET");
  }
}

function validateKey(key: string) {
  if (!key || key.includes("\0") || Buffer.byteLength(key, "utf8") > 1024) {
    throw new PrivateFileError("Invalid private file key.", "INVALID_KEY");
  }
}

function digest(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}

function metadata(row: {
  bucket: string;
  object_key: string;
  size_bytes: number;
  sha256: string;
  content_type: string;
}): PrivateFileMetadata {
  validateBucket(row.bucket);
  validateKey(row.object_key);
  if (
    !Number.isInteger(row.size_bytes) ||
    row.size_bytes < 1 ||
    row.size_bytes > PRIVATE_FILE_MAX_BYTES ||
    !/^[0-9a-f]{64}$/.test(row.sha256) ||
    row.content_type !== PRIVATE_FILE_CONTENT_TYPE
  ) {
    throw new PrivateFileError("Stored file metadata is invalid.", "CORRUPT_METADATA");
  }
  return {
    bucket: row.bucket,
    key: row.object_key,
    sizeBytes: row.size_bytes,
    sha256: row.sha256,
    contentType: row.content_type,
  };
}

export async function putPrivateFile({
  bucket,
  key,
  bytes: source,
  contentType = PRIVATE_FILE_CONTENT_TYPE,
  sha256,
  client,
}: FileWrite): Promise<PrivateFileMetadata> {
  validateBucket(bucket);
  validateKey(key);
  const bytes = Buffer.from(source);
  if (bytes.byteLength < 1 || bytes.byteLength > PRIVATE_FILE_MAX_BYTES) {
    throw new PrivateFileError("Private file size is outside the allowed limit.", "INVALID_SIZE");
  }
  if (contentType !== PRIVATE_FILE_CONTENT_TYPE) {
    throw new PrivateFileError("Unsupported private file content type.", "INVALID_CONTENT_TYPE");
  }
  const actualHash = digest(bytes);
  if (sha256 !== undefined && sha256.toLowerCase() !== actualHash) {
    throw new PrivateFileError("Private file checksum does not match.", "CHECKSUM_MISMATCH");
  }

  const executor = client ?? database();
  const result = await executor.query(
    `insert into public.private_files
       (bucket, object_key, body, content_type, size_bytes, sha256)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (bucket, object_key) do nothing
     returning bucket, object_key, size_bytes, sha256, content_type`,
    [bucket, key, bytes, contentType, bytes.byteLength, actualHash],
  );
  if (!result.rows[0]) {
    throw new PrivateFileError("Private file key already exists.", "KEY_EXISTS");
  }
  return metadata(result.rows[0]);
}

export async function getPrivateFile(
  bucket: PrivateFileBucket,
  key: string,
  client?: PoolClient,
): Promise<PrivateFile | null> {
  validateBucket(bucket);
  validateKey(key);
  const executor = client ?? database();
  const result = await executor.query(
    `select bucket, object_key, body, content_type, size_bytes, sha256
       from public.private_files where bucket = $1 and object_key = $2`,
    [bucket, key],
  );
  const row = result.rows[0];
  if (!row) return null;
  const info = metadata(row);
  const bytes = Buffer.from(row.body as Buffer);
  if (bytes.byteLength !== info.sizeBytes || digest(bytes) !== info.sha256) {
    throw new PrivateFileError("Stored file checksum verification failed.", "CHECKSUM_MISMATCH");
  }
  return { ...info, bytes };
}

export async function headPrivateFile(
  bucket: PrivateFileBucket,
  key: string,
  client?: PoolClient,
): Promise<PrivateFileMetadata | null> {
  validateBucket(bucket);
  validateKey(key);
  const executor = client ?? database();
  const result = await executor.query(
    `select bucket, object_key, content_type, size_bytes, sha256
       from public.private_files where bucket = $1 and object_key = $2`,
    [bucket, key],
  );
  return result.rows[0] ? metadata(result.rows[0]) : null;
}
