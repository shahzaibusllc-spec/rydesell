import sharp from "sharp";
import type { Readable } from "node:stream";
import {
  ObjectStorageService,
  objectStorageClient,
} from "./objectStorage";
import { logger } from "./logger";

const objectStorageService = new ObjectStorageService();

function parseBucketAndObject(fullPath: string): { bucketName: string; objectName: string } {
  const normalized = fullPath.startsWith("/") ? fullPath : `/${fullPath}`;
  const parts = normalized.split("/").filter(Boolean);
  if (parts.length < 2) {
    throw new Error(`Invalid object storage path: ${fullPath}`);
  }
  return {
    bucketName: parts[0],
    objectName: parts.slice(1).join("/"),
  };
}

function getSharePublicBaseDir(): string {
  const publicPaths = (process.env.PUBLIC_OBJECT_SEARCH_PATHS || "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (publicPaths.length > 0) {
    return publicPaths[0].replace(/\/+$/, "");
  }
  return objectStorageService.getPrivateObjectDir().replace(/\/+$/, "");
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * Reads a private original vehicle photo, strips ALL EXIF/GPS/IPTC/XMP metadata
 * while preserving orientation (.rotate() WITHOUT .withMetadata()), and writes
 * the clean JPEG to a dedicated public share path. Never touches the private original.
 */
export async function publishStrippedSharePhoto(params: {
  privateObjectPath: string;
  slug: string;
  photoId: number;
  index: number;
}): Promise<{ fileName: string; storageKey: string }> {
  const objectFile = await objectStorageService.getObjectEntityFile(params.privateObjectPath);
  const inputBuffer = await streamToBuffer(objectFile.createReadStream());

  const strippedBuffer = await sharp(inputBuffer)
    .rotate()
    .jpeg({ quality: 88, mozjpeg: true })
    .toBuffer();

  const fileName = `${String(params.index + 1).padStart(2, "0")}-${params.photoId}.jpg`;
  const baseDir = getSharePublicBaseDir();
  const storageKey = `${baseDir}/public-shares/${params.slug}/${fileName}`;
  const { bucketName, objectName } = parseBucketAndObject(storageKey);

  await objectStorageClient
    .bucket(bucketName)
    .file(objectName)
    .save(strippedBuffer, {
      contentType: "image/jpeg",
      resumable: false,
      metadata: {
        cacheControl: "public, max-age=3600",
      },
    });

  return { fileName, storageKey };
}

/**
 * Opens a read stream for a stripped public share photo, or returns null if missing.
 */
export async function readPublicSharePhoto(
  storageKey: string,
): Promise<{ stream: Readable; size?: number } | null> {
  const { bucketName, objectName } = parseBucketAndObject(storageKey);
  const file = objectStorageClient.bucket(bucketName).file(objectName);
  const [exists] = await file.exists();
  if (!exists) return null;
  const [metadata] = await file.getMetadata();
  const size = metadata.size ? Number(metadata.size) : undefined;
  return {
    stream: file.createReadStream(),
    size: Number.isFinite(size) ? size : undefined,
  };
}

/**
 * Best-effort deletes stripped public share copies from Object Storage.
 * Never touches or modifies private originals.
 */
export async function deletePublicSharePhotos(storageKeys: string[]): Promise<void> {
  for (const key of storageKeys) {
    if (!key || !key.includes("/public-shares/")) continue;
    try {
      const { bucketName, objectName } = parseBucketAndObject(key);
      await objectStorageClient
        .bucket(bucketName)
        .file(objectName)
        .delete({ ignoreNotFound: true });
    } catch (err) {
      logger.warn({ err, storageKey: key }, "Failed to delete public share photo (best-effort)");
    }
  }
}
