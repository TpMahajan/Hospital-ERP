import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { S3Client } from '@aws-sdk/client-s3';
import { loadConfig } from '../../src/config/index.js';
import {
  validateUpload,
  validateDeclaration,
  sanitizeFilename,
  normalizeMime,
} from '../../src/core/storage/file-validation.js';
import { buildObjectKey, assertKeyBelongsToOrganization } from '../../src/core/storage/keys.js';
import {
  MemoryStorageProvider,
  S3StorageProvider,
  createStorageProvider,
} from '../../src/core/storage/providers.js';
import { createStorageService } from '../../src/core/storage/storage.service.js';
import { testEnv } from '../helpers/harness.js';

const ORG = 'a'.repeat(24);
const OTHER_ORG = 'b'.repeat(24);
const PATIENT = 'c'.repeat(24);
const policy = {
  allowedMime: [
    'application/pdf',
    'image/png',
    'image/jpeg',
    'text/plain',
    'application/dicom',
    'image/webp',
  ],
  maxFileBytes: 1024,
};

const PDF = Buffer.from('%PDF-1.7\n%âãÏÓ\n1 0 obj\n');
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32),
]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32)]);

const codeOf = (fn) => {
  try {
    fn();
  } catch (e) {
    return e.code;
  }
  return null;
};

describe('file validation', () => {
  test('accepts files whose bytes, declared type and extension agree', () => {
    assert.equal(
      validateUpload(
        { buffer: PDF, filename: 'report.pdf', contentType: 'application/pdf' },
        policy,
      ).mime,
      'application/pdf',
    );
    assert.equal(
      validateUpload({ buffer: PNG, filename: 'x.PNG', contentType: 'image/png' }, policy).safeName,
      'x.PNG',
    );
    assert.equal(
      validateUpload(
        { buffer: JPEG, filename: 'scan.jpeg', contentType: 'image/jpeg; charset=binary' },
        policy,
      ).mime,
      'image/jpeg',
    );
    assert.equal(
      validateUpload(
        { buffer: Buffer.from('héllo notes'), filename: 'n.txt', contentType: 'text/plain' },
        policy,
      ).size,
      12,
    );
  });

  test('DICOM is recognised by its preamble marker', () => {
    const dcm = Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), Buffer.alloc(8)]);
    assert.equal(
      validateUpload({ buffer: dcm, filename: 'ct.dcm', contentType: 'application/dicom' }, policy)
        .mime,
      'application/dicom',
    );
  });

  test('rejects content that does not match the declared type (e.g. an exe renamed to .pdf)', () => {
    const exe = Buffer.from('MZ\x90\x00\x03\x00\x00\x00');
    assert.equal(
      codeOf(() =>
        validateUpload({ buffer: exe, filename: 'a.pdf', contentType: 'application/pdf' }, policy),
      ),
      'UNSUPPORTED_MEDIA_TYPE',
    );
    assert.equal(
      codeOf(() =>
        validateUpload({ buffer: PNG, filename: 'a.jpg', contentType: 'image/jpeg' }, policy),
      ),
      'UNSUPPORTED_MEDIA_TYPE',
    );
  });

  test('rejects binary data declared as text', () => {
    assert.equal(
      codeOf(() =>
        validateUpload(
          { buffer: Buffer.from([0, 1, 2, 3]), filename: 'a.txt', contentType: 'text/plain' },
          policy,
        ),
      ),
      'UNSUPPORTED_MEDIA_TYPE',
    );
  });

  test('rejects types outside the allow-list, mismatched extensions and active content', () => {
    const bad = (filename, contentType) =>
      codeOf(() => validateDeclaration({ filename, contentType, size: 10 }, policy));
    assert.equal(bad('a.exe', 'application/octet-stream'), 'UNSUPPORTED_MEDIA_TYPE');
    assert.equal(bad('a.svg', 'image/svg+xml'), 'UNSUPPORTED_MEDIA_TYPE');
    assert.equal(bad('a.html', 'text/html'), 'UNSUPPORTED_MEDIA_TYPE');
    assert.equal(bad('a.pdf', 'text/html'), 'UNSUPPORTED_MEDIA_TYPE');
    assert.equal(
      bad('a.png', 'application/pdf'),
      'UNSUPPORTED_MEDIA_TYPE',
      'extension must match type',
    );
    assert.equal(bad('noext', 'application/pdf'), 'UNSUPPORTED_MEDIA_TYPE');
    assert.equal(
      bad('invoice.php.pdf', 'application/pdf'),
      'UNSUPPORTED_MEDIA_TYPE',
      'double-extension trick',
    );
    assert.equal(bad('x.js.png', 'image/png'), 'UNSUPPORTED_MEDIA_TYPE');
    assert.equal(
      bad('a.pdf', 'application/vnd.ms-excel'),
      'UNSUPPORTED_MEDIA_TYPE',
      'allow-list is by mime',
    );
  });

  test('enforces size limits and rejects empty files', () => {
    assert.equal(
      codeOf(() =>
        validateDeclaration(
          { filename: 'a.pdf', contentType: 'application/pdf', size: 2048 },
          policy,
        ),
      ),
      'PAYLOAD_TOO_LARGE',
    );
    assert.equal(
      codeOf(() =>
        validateDeclaration({ filename: 'a.pdf', contentType: 'application/pdf', size: 0 }, policy),
      ),
      'VALIDATION_ERROR',
    );
    assert.equal(
      codeOf(() =>
        validateDeclaration(
          { filename: 'a.pdf', contentType: 'application/pdf', size: 1.5 },
          policy,
        ),
      ),
      'VALIDATION_ERROR',
    );
    assert.equal(
      codeOf(() =>
        validateUpload(
          { buffer: 'not a buffer', filename: 'a.pdf', contentType: 'application/pdf' },
          policy,
        ),
      ),
      'VALIDATION_ERROR',
    );
    assert.equal(
      codeOf(() =>
        validateUpload(
          {
            buffer: Buffer.concat([PDF, Buffer.alloc(2000)]),
            filename: 'a.pdf',
            contentType: 'application/pdf',
          },
          policy,
        ),
      ),
      'PAYLOAD_TOO_LARGE',
    );
  });

  test('filename sanitising removes paths, traversal, control and unicode tricks', () => {
    assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
    assert.equal(sanitizeFilename('C:\\Users\\x\\scan.pdf'), 'scan.pdf');
    assert.equal(sanitizeFilename('a b\tc\u0000d.pdf'), 'a_b_c_d.pdf');
    assert.equal(sanitizeFilename('..hidden'), 'hidden');
    assert.equal(sanitizeFilename(''), 'file');
    assert.equal(sanitizeFilename(undefined), 'file');
    assert.equal(sanitizeFilename('résumé.pdf'), 'r_sum_.pdf');
    assert.ok(sanitizeFilename('a'.repeat(500) + '.pdf').length <= 100);
    assert.equal(
      sanitizeFilename('x\u202Egnp.pdf').includes('\u202E'),
      false,
      'bidi override removed',
    );
  });

  test('mime normalisation', () => {
    assert.equal(normalizeMime('Image/PNG; charset=utf-8'), 'image/png');
    assert.equal(normalizeMime(undefined), '');
  });
});

describe('object keys', () => {
  test('keys are server-built, namespaced by organization and unique', () => {
    const k1 = buildObjectKey({
      organizationId: ORG,
      kind: 'patient-document',
      refs: { patientId: PATIENT },
      filename: 'a.pdf',
    });
    const k2 = buildObjectKey({
      organizationId: ORG,
      kind: 'patient-document',
      refs: { patientId: PATIENT },
      filename: 'a.pdf',
    });
    assert.match(
      k1,
      new RegExp(`^hospitals/${ORG}/patients/${PATIENT}/documents/[0-9a-f-]{36}-a\\.pdf$`),
    );
    assert.notEqual(k1, k2, 'never overwrites an existing object');
    assert.ok(!k1.startsWith('/'));
    assert.match(
      buildObjectKey({ organizationId: ORG, kind: 'export', filename: 'x.csv' }),
      new RegExp(`^hospitals/${ORG}/exports/`),
    );
    assert.match(
      buildObjectKey({
        organizationId: ORG,
        kind: 'staff-document',
        refs: { staffId: PATIENT },
        filename: 'x.pdf',
      }),
      /\/staff\/c{24}\/documents\//,
    );
  });

  test('refuses unknown kinds and non-ObjectId identifiers (no path injection through ids)', () => {
    assert.throws(() => buildObjectKey({ organizationId: ORG, kind: 'nope', filename: 'a' }));
    assert.throws(() => buildObjectKey({ organizationId: '../x', kind: 'export', filename: 'a' }));
    assert.throws(() =>
      buildObjectKey({
        organizationId: ORG,
        kind: 'patient-document',
        refs: { patientId: '../../x' },
        filename: 'a.pdf',
      }),
    );
    assert.throws(() =>
      buildObjectKey({
        organizationId: ORG,
        kind: 'patient-document',
        refs: {},
        filename: 'a.pdf',
      }),
    );
  });

  test('a hostile filename cannot escape the folder', () => {
    const k = buildObjectKey({
      organizationId: ORG,
      kind: 'export',
      filename: '../../../other/evil.csv',
    });
    assert.ok(k.startsWith(`hospitals/${ORG}/exports/`));
    assert.ok(!k.includes('..'));
  });

  test('assertKeyBelongsToOrganization enforces tenant isolation and rejects tricks', () => {
    const own = `hospitals/${ORG}/patients/${PATIENT}/documents/x.pdf`;
    assert.doesNotThrow(() => assertKeyBelongsToOrganization(own, ORG));
    const deny = (key, org = ORG) =>
      assert.throws(
        () => assertKeyBelongsToOrganization(key, org),
        (e) => e.code === 'FORBIDDEN',
        String(key),
      );
    deny(own, OTHER_ORG);
    deny(`hospitals/${OTHER_ORG}/x.pdf`);
    deny(`hospitals/${ORG}/../${OTHER_ORG}/x.pdf`);
    deny(`hospitals/${ORG}//x.pdf`);
    deny(`/hospitals/${ORG}/x.pdf`);
    deny(`hospitals/${ORG}/`);
    deny(`hospitals/${ORG}`);
    deny(`hospitals/${ORG}/a b.pdf`);
    deny(`hospitals/${ORG}/./x.pdf`);
    deny(`hospitals/${ORG}0/x.pdf`, ORG);
    deny(undefined);
    deny(42);
    deny(`hospitals/${ORG}/${'a'.repeat(1100)}`);
  });
});

describe('providers share one contract', () => {
  const contract = (name, makeProvider) => {
    test(`${name}: upload → exists → download → delete`, async () => {
      const p = makeProvider();
      const key = `hospitals/${ORG}/exports/x.txt`;
      assert.equal(await p.exists(key), false);
      await p.upload({ key, body: Buffer.from('hello'), contentType: 'text/plain' });
      assert.equal(await p.exists(key), true);
      const got = await p.download(key);
      assert.equal(got.body.toString(), 'hello');
      await p.delete(key);
      assert.equal(await p.exists(key), false);
      await assert.doesNotReject(() => p.delete(key), 'delete is idempotent');
    });
  };
  contract('memory', () => new MemoryStorageProvider());

  // S3 provider driven through an injected client — verifies the commands we send.
  contract('s3 (stubbed client)', () => {
    const objects = new Map();
    const client = {
      async send(cmd) {
        const { Key, Body, ContentType } = cmd.input;
        switch (cmd.constructor.name) {
          case 'PutObjectCommand':
            objects.set(Key, { Body, ContentType, input: cmd.input });
            return { ETag: '"e"' };
          case 'HeadObjectCommand':
            if (!objects.has(Key))
              throw Object.assign(new Error('nf'), {
                name: 'NotFound',
                $metadata: { httpStatusCode: 404 },
              });
            return {};
          case 'GetObjectCommand':
            return {
              Body: { transformToByteArray: async () => objects.get(Key).Body },
              ContentType: objects.get(Key).ContentType,
            };
          case 'DeleteObjectCommand':
            objects.delete(Key);
            return {};
          default:
            throw new Error('unexpected');
        }
      },
    };
    client.objects = objects;
    return new S3StorageProvider({ s3: { bucket: 'b', sse: 'AES256' }, client });
  });

  test('s3: uploads request server-side encryption (and KMS key when configured)', async () => {
    const sent = [];
    const client = { send: async (c) => sent.push(c.input) };
    await new S3StorageProvider({ s3: { bucket: 'b', sse: 'AES256' }, client }).upload({
      key: 'k',
      body: Buffer.from('x'),
      contentType: 'text/plain',
    });
    await new S3StorageProvider({
      s3: { bucket: 'b', sse: 'aws:kms', kmsKeyId: 'kid' },
      client,
    }).upload({ key: 'k', body: Buffer.from('x'), contentType: 'text/plain' });
    assert.equal(sent[0].ServerSideEncryption, 'AES256');
    assert.equal(sent[1].ServerSideEncryption, 'aws:kms');
    assert.equal(sent[1].SSEKMSKeyId, 'kid');
  });

  test('s3: exists propagates unexpected errors (access denied is not "missing")', async () => {
    const p = new S3StorageProvider({
      s3: { bucket: 'b', sse: 'AES256' },
      client: {
        send: async () => {
          throw Object.assign(new Error('denied'), {
            name: 'AccessDenied',
            $metadata: { httpStatusCode: 403 },
          });
        },
      },
    });
    await assert.rejects(() => p.exists('k'), /denied/);
  });

  test('s3: real presigning (offline) binds method, expiry, content type and length', async () => {
    const client = new S3Client({
      region: 'ap-south-1',
      credentials: { accessKeyId: 'AKIAEXAMPLE', secretAccessKey: 'example-not-a-real-secret' },
    });
    const p = new S3StorageProvider({ s3: { bucket: 'hosp-bucket', sse: 'AES256' }, client });
    const put = await p.getSignedUrl({
      key: `hospitals/${ORG}/exports/a.pdf`,
      operation: 'put',
      expiresInSeconds: 300,
      contentType: 'application/pdf',
      contentLength: 1234,
    });
    const u = new URL(put.url);
    assert.equal(put.method, 'PUT');
    assert.equal(u.searchParams.get('X-Amz-Expires'), '300');
    const signed = (u.searchParams.get('X-Amz-SignedHeaders') ?? '').split(';');
    assert.ok(signed.includes('content-type'), `content-type must be signed: ${signed}`);
    assert.ok(signed.includes('content-length'), `content-length must be signed: ${signed}`);
    assert.deepEqual(put.headers, {
      'Content-Type': 'application/pdf',
      'x-amz-server-side-encryption': 'AES256',
    });
    // Every signed header (other than host) must be one the client is told to send.
    const mustSend = signed.filter((h) => h !== 'host').sort();
    const willSend = [
      ...Object.keys(put.headers).map((h) => h.toLowerCase()),
      'content-length',
    ].sort();
    assert.deepEqual(mustSend, willSend);
    assert.ok(u.pathname.includes(`hospitals/${ORG}/exports/a.pdf`));

    const get = await p.getSignedUrl({
      key: `hospitals/${ORG}/exports/a.pdf`,
      operation: 'get',
      expiresInSeconds: 60,
      filename: 'a"b.pdf',
    });
    const g = new URL(get.url);
    assert.equal(get.method, 'GET');
    assert.match(
      g.searchParams.get('response-content-disposition'),
      /^attachment; filename="ab\.pdf"$/,
    );
  });

  test('createStorageProvider honours STORAGE_PROVIDER', () => {
    assert.ok(createStorageProvider(loadConfig(testEnv())) instanceof MemoryStorageProvider);
  });
});

describe('StorageService', () => {
  const makeService = (overrides = {}) => {
    const events = [];
    const provider = new MemoryStorageProvider();
    const config = loadConfig(testEnv({ STORAGE_MAX_FILE_BYTES: '1024', ...overrides }));
    const audit = { record: async (e) => events.push(e) };
    return { svc: createStorageService({ provider, config, audit }), provider, events };
  };
  const refs = { patientId: PATIENT };

  test('upload validates, stores under the org prefix, and audits', async () => {
    const { svc, provider, events } = makeService();
    const res = await svc.upload({
      organizationId: ORG,
      kind: 'patient-report',
      refs,
      file: { buffer: PDF, filename: 'Lab Report.pdf', contentType: 'application/pdf' },
    });
    assert.ok(res.key.startsWith(`hospitals/${ORG}/patients/${PATIENT}/reports/`));
    assert.equal(res.originalFilename, 'Lab_Report.pdf');
    assert.equal(await provider.exists(res.key), true);
    assert.equal(events[0].event, 'FILE_UPLOADED');
    // Audit carries an opaque id — never the key (which embeds ids and the file name; too long for an audit target).
    assert.equal(events[0].target.id, res.key.split('/').at(-1).slice(0, 36));
    assert.match(events[0].target.id, /^[0-9a-f-]{36}$/);
    assert.equal(JSON.stringify(events[0]).includes('Lab_Report'), false);
  });

  test('invalid uploads are refused before anything is stored', async () => {
    const { svc, provider } = makeService();
    await assert.rejects(
      () =>
        svc.upload({
          organizationId: ORG,
          kind: 'patient-report',
          refs,
          file: {
            buffer: Buffer.from('MZ....'),
            filename: 'a.pdf',
            contentType: 'application/pdf',
          },
        }),
      (e) => e.code === 'UNSUPPORTED_MEDIA_TYPE',
    );
    assert.equal(provider.objects.size, 0);
  });

  test('a failing malware scan blocks the upload with a client-safe error', async () => {
    const provider = new MemoryStorageProvider();
    const config = loadConfig(testEnv());
    const svc = createStorageService({
      provider,
      config,
      audit: { record: async () => {} },
      scanner: { scan: async () => ({ clean: false }) },
    });
    await assert.rejects(
      () =>
        svc.upload({
          organizationId: ORG,
          kind: 'export',
          file: { buffer: PDF, filename: 'a.pdf', contentType: 'application/pdf' },
        }),
      (e) => e.code === 'VALIDATION_ERROR',
    );
    assert.equal(provider.objects.size, 0);
  });

  test('download / signed URL / delete refuse keys from another organization', async () => {
    const { svc, provider } = makeService();
    const { key } = await svc.upload({
      organizationId: ORG,
      kind: 'export',
      file: { buffer: PDF, filename: 'a.pdf', contentType: 'application/pdf' },
    });
    for (const op of [
      () => svc.download({ organizationId: OTHER_ORG, key }),
      () => svc.createDownloadUrl({ organizationId: OTHER_ORG, key, filename: 'a.pdf' }),
      () => svc.remove({ organizationId: OTHER_ORG, key }),
    ]) {
      await assert.rejects(op, (e) => e.code === 'FORBIDDEN');
    }
    assert.equal(await provider.exists(key), true, 'object untouched by the denied delete');
  });

  test('download and signed download audit FILE_ACCESSED; missing objects are 404', async () => {
    const { svc, events } = makeService();
    const { key } = await svc.upload({
      organizationId: ORG,
      kind: 'export',
      file: { buffer: PDF, filename: 'a.pdf', contentType: 'application/pdf' },
    });
    const file = await svc.download({ organizationId: ORG, key });
    assert.equal(file.body.equals(PDF), true);
    const url = await svc.createDownloadUrl({ organizationId: ORG, key, filename: 'a.pdf' });
    assert.ok(url.expiresAt);
    assert.equal(events.filter((e) => e.event === 'FILE_ACCESSED').length, 2);
    await assert.rejects(
      () => svc.download({ organizationId: ORG, key: `hospitals/${ORG}/exports/missing.pdf` }),
      (e) => e.code === 'NOT_FOUND',
    );
  });

  test('signed upload URLs validate the declaration (type, size) before being issued', async () => {
    const { svc } = makeService();
    const ok = await svc.createUploadUrl({
      organizationId: ORG,
      kind: 'patient-document',
      refs,
      filename: 'a.pdf',
      contentType: 'application/pdf',
      size: 500,
    });
    assert.equal(ok.method, 'PUT');
    assert.ok(ok.key.startsWith(`hospitals/${ORG}/patients/${PATIENT}/documents/`));
    assert.equal(ok.verified, false);
    await assert.rejects(
      () =>
        svc.createUploadUrl({
          organizationId: ORG,
          kind: 'patient-document',
          refs,
          filename: 'a.exe',
          contentType: 'application/pdf',
          size: 5,
        }),
      (e) => e.code === 'UNSUPPORTED_MEDIA_TYPE',
    );
    await assert.rejects(
      () =>
        svc.createUploadUrl({
          organizationId: ORG,
          kind: 'patient-document',
          refs,
          filename: 'a.pdf',
          contentType: 'application/pdf',
          size: 99999,
        }),
      (e) => e.code === 'PAYLOAD_TOO_LARGE',
    );
  });
});
