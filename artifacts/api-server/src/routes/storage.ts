import { Router, type IRouter } from "express";
import { eq, and } from "drizzle-orm";
import {
  db,
  audioUploadsTable,
  imageUploadsTable,
  generatedReportsTable,
} from "@workspace/db";
import { ObjectStorageService, ObjectNotFoundError } from "../lib/objectStorage";
import { resolveActor, type ActorRequest } from "../lib/auth";

const router: IRouter = Router();
const objectStorageService = new ObjectStorageService();

const ALLOWED_MIME_PREFIXES = ["image/", "audio/", "application/pdf"];
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25MB cap

router.post("/storage/uploads/request-url", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const { name, size, contentType } = req.body ?? {};
  if (!name || typeof name !== "string") {
    res.status(400).json({ error: "Missing file name" });
    return;
  }
  const numericSize = Number(size ?? 0);
  if (numericSize > MAX_UPLOAD_BYTES) {
    res.status(400).json({ error: "File exceeds 25MB maximum upload size." });
    return;
  }
  const mime = typeof contentType === "string" ? contentType : "application/octet-stream";
  if (!ALLOWED_MIME_PREFIXES.some((prefix) => mime.startsWith(prefix))) {
    res.status(400).json({ error: "Unsupported file type. Upload audio, image, or PDF files only." });
    return;
  }

  try {
    const uploadURL = await objectStorageService.getObjectEntityUploadURL();
    const objectPath = objectStorageService.normalizeObjectEntityPath(uploadURL);
    res.json({
      uploadURL,
      objectPath,
      metadata: { name, size: numericSize, contentType: mime },
    });
  } catch (err) {
    req.log.error({ err }, "Failed to generate presigned upload URL");
    res.status(500).json({ error: "Failed to prepare secure upload URL." });
  }
});

router.get("/storage/objects/{*objectPath}", resolveActor, async (req: ActorRequest, res): Promise<void> => {
  const rawParam = req.params.objectPath;
  const tail = Array.isArray(rawParam) ? rawParam.join("/") : rawParam;
  const normalizedPath = `/objects/${tail}`;

  const roles = req.actorRoles ?? [];
  const isStaff =
    roles.includes("super_admin") ||
    roles.includes("fulfilment") ||
    roles.includes("support");

  if (!isStaff) {
    const actorId = req.actorId!;
    const [img] = await db
      .select({ id: imageUploadsTable.id })
      .from(imageUploadsTable)
      .where(and(eq(imageUploadsTable.objectPath, normalizedPath), eq(imageUploadsTable.userId, actorId)))
      .limit(1);

    const [aud] = !img
      ? await db
          .select({ id: audioUploadsTable.id })
          .from(audioUploadsTable)
          .where(and(eq(audioUploadsTable.objectPath, normalizedPath), eq(audioUploadsTable.userId, actorId)))
          .limit(1)
      : [null];

    const [rep] = !img && !aud
      ? await db
          .select({ id: generatedReportsTable.id })
          .from(generatedReportsTable)
          .where(and(eq(generatedReportsTable.pdfObjectPath, normalizedPath), eq(generatedReportsTable.userId, actorId)))
          .limit(1)
      : [null];

    if (!img && !aud && !rep) {
      res.status(403).json({ error: "Access denied to private file." });
      return;
    }
  }

  try {
    const objectFile = await objectStorageService.getObjectEntityFile(normalizedPath);
    const response = await objectStorageService.downloadObject(objectFile, 300);
    res.status(response.status);
    response.headers.forEach((value, key) => res.setHeader(key, value));
    if (response.body) {
      const { Readable } = await import("node:stream");
      Readable.fromWeb(response.body as unknown as import("node:stream/web").ReadableStream).pipe(res);
    } else {
      res.end();
    }
  } catch (err) {
    if (err instanceof ObjectNotFoundError) {
      res.status(404).json({ error: "File not found." });
      return;
    }
    req.log.error({ err, normalizedPath }, "Failed to serve private object");
    res.status(500).json({ error: "Failed to retrieve file." });
  }
});

export default router;
