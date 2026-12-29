import { reserveUpload, releaseUpload, sweepReservations } from './upload-quota';
import { HttpError } from './http';
import { fileHeaders } from './media-types';
import { logger } from './logger';
import { randomUUID } from 'crypto';
import { Readable } from 'stream';
import { File, Storage } from '@google-cloud/storage';

import {
  canAccessObject,
  ObjectAclPolicy,
  ObjectPermission,
  setObjectAclPolicy,
} from './objectAcl';

const REPLIT_SIDECAR_ENDPOINT = 'http://127.0.0.1:1106';

export const objectStorageClient = new Storage({
  credentials: {
    audience: 'replit',
    subject_token_type: 'access_token',
    token_url: `${REPLIT_SIDECAR_ENDPOINT}/token`,
    type: 'external_account',
    credential_source: {
      url: `${REPLIT_SIDECAR_ENDPOINT}/credential`,
      format: {
        type: 'json',
        subject_token_field_name: 'access_token',
      },
    },
    universe_domain: 'googleapis.com',
  },
  projectId: '',
});

export class ObjectNotFoundError extends Error {
  constructor() {
    super('Object not found');
    this.name = 'ObjectNotFoundError';
    Object.setPrototypeOf(this, ObjectNotFoundError.prototype);
  }
}

export class ObjectStorageService {
  constructor() {}

  getPublicObjectSearchPaths(): Array<string> {
    const pathsStr = process.env.PUBLIC_OBJECT_SEARCH_PATHS || '';
    const paths = Array.from(
      new Set(
        pathsStr
          .split(',')
          .map((path) => path.trim())
          .filter((path) => path.length > 0),
      ),
    );
    if (paths.length === 0) {
      throw new Error(
        "PUBLIC_OBJECT_SEARCH_PATHS not set. Create a bucket in 'Object Storage' " +
          'tool and set PUBLIC_OBJECT_SEARCH_PATHS env var (comma-separated paths).',
      );
    }
    return paths;
  }

  getPrivateObjectDir(): string {
    const dir = process.env.PRIVATE_OBJECT_DIR || '';
    if (!dir) {
      throw new Error(
        "PRIVATE_OBJECT_DIR not set. Create a bucket in 'Object Storage' " +
          'tool and set PRIVATE_OBJECT_DIR env var.',
      );
    }
    return dir;
  }

  async searchPublicObject(filePath: string): Promise<File | null> {
    for (const searchPath of this.getPublicObjectSearchPaths()) {
      const fullPath = `${searchPath}/${filePath}`;

      const { bucketName, objectName } = parseObjectPath(fullPath);
      const bucket = objectStorageClient.bucket(bucketName);
      const file = bucket.file(objectName);

      const [exists] = await file.exists();
      if (exists) {
        return file;
      }
    }

    return null;
  }

  async downloadObject(
    file: File,
  ): Promise<Response> {
    const [metadata] = await file.getMetadata();
    const nodeStream = file.createReadStream({ decompress: false });
    const webStream = Readable.toWeb(nodeStream) as ReadableStream;

    const headers: Record<string, string> = fileHeaders(metadata.contentType, undefined, false);
    if (metadata.size) {
      headers['Content-Length'] = String(metadata.size);
    }

    return new Response(webStream, { headers });
  }

  async startTransfer(purpose: 'rig' | 'library' | 'ojt', userId: number, contentType: string, size: number, origin?: string) {
    if (!Number.isSafeInteger(size) || size < 1) throw new HttpError(400, 'Choose a non-empty file.');
    const id = `incoming/${purpose}/${userId}/${randomUUID()}`;
    const file = this.privateFile(id);
    const objectPath = `/objects/${id}`;
    await reserveUpload(objectPath, userId, size);
    const [uploadURL] = await file.createResumableUpload({
      origin, metadata: { contentType, contentLength: size, metadata: { expectedSize: String(size), expectedType: contentType } },
      preconditionOpts: { ifGenerationMatch: 0 },
    }).catch(async err => {
      await releaseUpload(objectPath);
      throw err;
    });
    return { uploadURL, objectPath, resumable: true };
  }

  async sweepIncoming() {
    return sweepReservations(async path => {
      if (/^\/objects\/accepted\/(ojt|rig)\/[a-f0-9-]{36}$/.test(path)) {
        const { isReferenced } = await import('./stored-files');
        if (await isReferenced(path)) return;
      } else if (!/^\/objects\/incoming\/(rig|library|ojt)\/\d+\/[a-f0-9-]{36}$/.test(path)) throw new Error('Invalid reservation');
      await this.privateFile(path.slice('/objects/'.length)).delete();
    });
  }

  // Also collect legacy uploads and sessions finalized after their reservation
  // expired. Stream the listing, never list or delete accepted/ or uploads/.
  async sweepUntracked() {
    const { bucketName, objectName: prefix } = parseObjectPath(`${this.getPrivateObjectDir().replace(/\/$/, '')}/incoming/`);
    const bucket = objectStorageClient.bucket(bucketName);
    const cutoff = Date.now() - 24 * 3600_000;
    for await (const file of bucket.getFilesStream({ prefix })) {
      if (!file.name.startsWith(prefix) || !/^(rig|library|ojt)\/\d+\/[a-f0-9-]{36}$/.test(file.name.slice(prefix.length))) continue;
      const { timeCreated, generation } = file.metadata;
      if (generation && Date.parse(timeCreated) < cutoff) {
        try {
          await file.delete({ ifGenerationMatch: generation });
          await releaseUpload(`/objects/incoming/${file.name.slice(prefix.length)}`);
        } catch {
          logger.warn('Could not remove expired incoming file');
        }
      }
    }
  }

  private privateFile(id: string) {
    const { bucketName, objectName } = parseObjectPath(`${this.getPrivateObjectDir().replace(/\/$/, '')}/${id}`);
    return objectStorageClient.bucket(bucketName).file(objectName);
  }

  /** Only the server writes final names. Concurrent registrations may copy, but
   * only the request that consumes this exact generation may publish its copy. */
  async consumeUpload(path: string, purpose: 'rig' | 'library' | 'ojt', userId: number, type: string, maxBytes: number, declaredSize?: number) {
    const prefix = `/objects/incoming/${purpose}/${userId}/`;
    if (!path.startsWith(prefix) || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(path.slice(prefix.length))) {
      throw new HttpError(400, 'Select and upload the file again.');
    }
    const source = this.privateFile(path.slice('/objects/'.length));
    try {
      const [meta] = await source.getMetadata();
      const size = Number(meta.size);
      if (meta.contentEncoding || !meta.generation || !Number.isSafeInteger(size) || size <= 0 || size > maxBytes ||
          (declaredSize !== undefined && declaredSize !== size) || meta.metadata?.expectedSize !== String(size) ||
          meta.contentType !== type || meta.metadata?.expectedType !== type) {
        if (meta.generation) {
          try {
            await source.delete({ ifGenerationMatch: meta.generation });
            await releaseUpload(path);
          } catch {
            logger.warn('Rejected upload cleanup deferred to sweep');
          }
        }
        if (meta.contentEncoding) throw new HttpError(400, purpose === 'rig'
          ? 'Encoded files are not supported. Upload the original photo or video.'
          : 'Encoded files are not supported. Upload the original file.');
        throw new HttpError(400, 'The stored file type or size does not match the upload.');
      }
      const id = `accepted/${purpose}/${randomUUID()}`;
      const target = this.privateFile(id);
      // Bound concurrent copies separately so a full incoming quota can
      // still be finalized. A crash leaves a sweepable reservation.
      if (purpose !== 'library') await reserveUpload(`/objects/${id}`, userId, size);
      await source.copy(target, { preconditionOpts: { ifGenerationMatch: 0 } });
      try {
        await source.delete({ ifGenerationMatch: meta.generation });
      } catch (err) {
        await target.delete().then(async () => {
          if (purpose !== 'library') await releaseUpload(`/objects/${id}`);
        }).catch(() => logger.warn('Could not remove unused upload copy'));
        throw err;
      }
      await releaseUpload(path);
      return { objectPath: `/objects/${id}`, size };
    } catch (err) {
      if (err instanceof HttpError) throw err;
      if ([404, 412].includes(Number((err as { code?: number }).code))) {
        throw new HttpError(410, 'Upload missing or already used. Select and upload the file again.');
      }
      throw new HttpError(503, 'Could not verify the upload. Try again.');
    }
  }

  async getObjectEntityFile(objectPath: string): Promise<File> {
    if (!objectPath.startsWith('/objects/')) {
      throw new ObjectNotFoundError();
    }

    const parts = objectPath.slice(1).split('/');
    if (parts.length < 2) {
      throw new ObjectNotFoundError();
    }

    const entityId = parts.slice(1).join('/');
    let entityDir = this.getPrivateObjectDir();
    if (!entityDir.endsWith('/')) {
      entityDir = `${entityDir}/`;
    }
    const objectEntityPath = `${entityDir}${entityId}`;
    const { bucketName, objectName } = parseObjectPath(objectEntityPath);
    const bucket = objectStorageClient.bucket(bucketName);
    const objectFile = bucket.file(objectName);
    const [exists] = await objectFile.exists();
    if (!exists) {
      throw new ObjectNotFoundError();
    }
    return objectFile;
  }

  /** Saves a file made on the server (e.g. a converted PDF) to private storage; returns its /objects/... path. */
  async uploadServerFile(localPath: string, contentType: string): Promise<string> {
    const privateObjectDir = this.getPrivateObjectDir();
    const objectId = `uploads/${randomUUID()}`;
    const { bucketName, objectName } = parseObjectPath(`${privateObjectDir.replace(/\/$/, '')}/${objectId}`);
    await objectStorageClient.bucket(bucketName).upload(localPath, { destination: objectName, contentType, resumable: false });
    return `/objects/${objectId}`;
  }

  normalizeObjectEntityPath(rawPath: string): string {
    if (!rawPath.startsWith('https://storage.googleapis.com/')) {
      return rawPath;
    }

    const url = new URL(rawPath);
    const rawObjectPath = url.pathname;

    let objectEntityDir = this.getPrivateObjectDir();
    if (!objectEntityDir.endsWith('/')) {
      objectEntityDir = `${objectEntityDir}/`;
    }

    if (!rawObjectPath.startsWith(objectEntityDir)) {
      return rawObjectPath;
    }

    const entityId = rawObjectPath.slice(objectEntityDir.length);
    return `/objects/${entityId}`;
  }

  async trySetObjectEntityAclPolicy(
    rawPath: string,
    aclPolicy: ObjectAclPolicy,
  ): Promise<string> {
    const normalizedPath = this.normalizeObjectEntityPath(rawPath);
    if (!normalizedPath.startsWith('/')) {
      return normalizedPath;
    }

    const objectFile = await this.getObjectEntityFile(normalizedPath);
    await setObjectAclPolicy(objectFile, aclPolicy);
    return normalizedPath;
  }

  async canAccessObjectEntity({
    userId,
    objectFile,
    requestedPermission,
  }: {
    userId?: string;
    objectFile: File;
    requestedPermission?: ObjectPermission;
  }): Promise<boolean> {
    return canAccessObject({
      userId,
      objectFile,
      requestedPermission: requestedPermission ?? ObjectPermission.READ,
    });
  }
}

function parseObjectPath(path: string): {
  bucketName: string;
  objectName: string;
} {
  if (!path.startsWith('/')) {
    path = `/${path}`;
  }
  const pathParts = path.split('/');
  if (pathParts.length < 3) {
    throw new Error('Invalid path: must contain at least a bucket name');
  }

  const bucketName = pathParts[1];
  const objectName = pathParts.slice(2).join('/');

  return {
    bucketName,
    objectName,
  };
}
