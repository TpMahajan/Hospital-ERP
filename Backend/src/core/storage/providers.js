import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * StorageProvider interface (the only thing business code may depend on, via StorageService):
 *
 *   upload({ key, body: Buffer, contentType, metadata? })      -> { key, size, etag? }
 *   download(key)                                              -> { body: Buffer, contentType, size }
 *   delete(key)                                                -> void (idempotent)
 *   exists(key)                                                -> boolean
 *   getSignedUrl({ key, operation: 'get'|'put', expiresInSeconds,
 *                  contentType?, contentLength?, filename? })  -> { url, method, headers }
 *
 * S3StorageProvider is the production provider; MemoryStorageProvider backs tests and local
 * development without AWS. Both are exercised by the same contract test suite.
 */

export class S3StorageProvider {
  /**
   * @param {object} opts
   * @param {object} opts.s3        config.storage.s3
   * @param {S3Client} [opts.client] injectable for tests
   */
  constructor({ s3, client }) {
    this.bucket = s3.bucket;
    this.sse = s3.sse;
    this.kmsKeyId = s3.kmsKeyId;
    this.client =
      client ??
      new S3Client({
        region: s3.region,
        endpoint: s3.endpoint || undefined,
        forcePathStyle: s3.forcePathStyle,
        // With no explicit keys the SDK uses its default chain (IAM role on EC2/ECS) — preferred.
        credentials:
          s3.accessKeyId && s3.secretAccessKey
            ? { accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey }
            : undefined,
      });
  }

  #encryption() {
    return {
      ServerSideEncryption: this.sse,
      ...(this.sse === 'aws:kms' && this.kmsKeyId ? { SSEKMSKeyId: this.kmsKeyId } : {}),
    };
  }

  #encryptionHeaders() {
    return {
      'x-amz-server-side-encryption': this.sse,
      ...(this.sse === 'aws:kms' && this.kmsKeyId
        ? { 'x-amz-server-side-encryption-aws-kms-key-id': this.kmsKeyId }
        : {}),
    };
  }

  async upload({ key, body, contentType, metadata }) {
    const res = await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
        ContentLength: body.length,
        Metadata: metadata,
        ...this.#encryption(),
      }),
    );
    return { key, size: body.length, etag: res.ETag };
  }

  async download(key) {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    const body = Buffer.from(await res.Body.transformToByteArray());
    return { body, contentType: res.ContentType, size: body.length };
  }

  async delete(key) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async exists(key) {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (err) {
      if (err?.name === 'NotFound' || err?.$metadata?.httpStatusCode === 404) return false;
      throw err;
    }
  }

  async getSignedUrl({ key, operation, expiresInSeconds, contentType, contentLength, filename }) {
    if (operation === 'put') {
      // Content-Type and Content-Length are part of the signature: the client cannot upload a
      // different type or size than the one that was validated when the URL was issued.
      const url = await getSignedUrl(
        this.client,
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: key,
          ContentType: contentType,
          ContentLength: contentLength,
          ...this.#encryption(),
        }),
        // The presigner does not sign Content-Type unless told to.
        { expiresIn: expiresInSeconds, signableHeaders: new Set(['content-type']) },
      );
      // Every signed header must be sent by the client exactly as listed, or S3 rejects the PUT.
      return {
        url,
        method: 'PUT',
        headers: { 'Content-Type': contentType, ...this.#encryptionHeaders() },
      };
    }
    const url = await getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        // Force download rather than inline rendering of user-supplied content.
        ResponseContentDisposition: `attachment; filename="${(filename ?? 'file').replace(/"/g, '')}"`,
      }),
      { expiresIn: expiresInSeconds },
    );
    return { url, method: 'GET', headers: {} };
  }
}

export class MemoryStorageProvider {
  constructor() {
    this.objects = new Map();
  }

  async upload({ key, body, contentType, metadata }) {
    this.objects.set(key, { body: Buffer.from(body), contentType, metadata });
    return { key, size: body.length };
  }

  async download(key) {
    const obj = this.objects.get(key);
    if (!obj) {
      const err = new Error('NoSuchKey');
      err.name = 'NoSuchKey';
      throw err;
    }
    return { body: obj.body, contentType: obj.contentType, size: obj.body.length };
  }

  async delete(key) {
    this.objects.delete(key);
  }

  async exists(key) {
    return this.objects.has(key);
  }

  async getSignedUrl({ key, operation, expiresInSeconds, contentType }) {
    const expires = Date.now() + expiresInSeconds * 1000;
    return {
      url: `memory://${operation}/${key}?expires=${expires}`,
      method: operation === 'put' ? 'PUT' : 'GET',
      headers: operation === 'put' ? { 'Content-Type': contentType } : {},
    };
  }
}

export function createStorageProvider(config) {
  if (config.storage.provider === 'memory') return new MemoryStorageProvider();
  return new S3StorageProvider({ s3: config.storage.s3 });
}
