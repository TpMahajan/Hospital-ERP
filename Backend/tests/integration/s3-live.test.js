import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { S3Client, CreateBucketCommand, HeadBucketCommand } from '@aws-sdk/client-s3';
import { S3StorageProvider } from '../../src/core/storage/providers.js';
import { createStorageService } from '../../src/core/storage/storage.service.js';
import { testConfig } from '../helpers/harness.js';

// Runs only against a real S3-compatible endpoint (MinIO locally, a scratch bucket in CI):
//   docker compose --profile s3 up -d minio
//   TEST_S3_ENDPOINT=http://127.0.0.1:9000 TEST_S3_ACCESS_KEY=… TEST_S3_SECRET_KEY=… npm run test:integration
const { TEST_S3_ENDPOINT, TEST_S3_ACCESS_KEY, TEST_S3_SECRET_KEY } = process.env;
const skip =
  TEST_S3_ENDPOINT && TEST_S3_ACCESS_KEY && TEST_S3_SECRET_KEY ? false : 'TEST_S3_* not set';

const ORG = 'a'.repeat(24);
const PATIENT = 'b'.repeat(24);
const BUCKET = `hms-test-${Date.now()}`;
const PDF = Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n');

let service;
let provider;
before(async () => {
  if (skip) return;
  const s3 = {
    bucket: BUCKET,
    region: 'us-east-1',
    endpoint: TEST_S3_ENDPOINT,
    forcePathStyle: true,
    accessKeyId: TEST_S3_ACCESS_KEY,
    secretAccessKey: TEST_S3_SECRET_KEY,
    sse: 'AES256',
  };
  const client = new S3Client({
    region: s3.region,
    endpoint: s3.endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: s3.accessKeyId, secretAccessKey: s3.secretAccessKey },
  });
  await client.send(new CreateBucketCommand({ Bucket: BUCKET }));
  await client.send(new HeadBucketCommand({ Bucket: BUCKET }));
  provider = new S3StorageProvider({ s3, client });
  service = createStorageService({
    provider,
    config: testConfig(),
    audit: { record: async () => {} },
  });
});

test('upload → exists → download round trip through the S3 provider', { skip }, async () => {
  const { key } = await service.upload({
    organizationId: ORG,
    kind: 'patient-report',
    refs: { patientId: PATIENT },
    file: { buffer: PDF, filename: 'r.pdf', contentType: 'application/pdf' },
  });
  assert.equal(await provider.exists(key), true);
  assert.equal((await service.download({ organizationId: ORG, key })).body.equals(PDF), true);
  await service.remove({ organizationId: ORG, key });
  assert.equal(await provider.exists(key), false);
});

test(
  'signed upload URL: the declared type and size are enforced by S3 itself',
  { skip },
  async () => {
    const issued = await service.createUploadUrl({
      organizationId: ORG,
      kind: 'patient-document',
      refs: { patientId: PATIENT },
      filename: 'scan.pdf',
      contentType: 'application/pdf',
      size: PDF.length,
    });

    const ok = await fetch(issued.url, {
      method: 'PUT',
      headers: { ...issued.headers },
      body: PDF,
    });
    assert.equal(ok.status, 200, await ok.text());
    assert.equal(await provider.exists(issued.key), true);

    const wrongType = await fetch(issued.url, {
      method: 'PUT',
      headers: { ...issued.headers, 'Content-Type': 'text/html' },
      body: PDF,
    });
    assert.equal(wrongType.status, 403, 'a different Content-Type must not match the signature');

    const wrongSize = await fetch(issued.url, {
      method: 'PUT',
      headers: { ...issued.headers },
      body: Buffer.concat([PDF, PDF]),
    });
    assert.equal(wrongSize.status, 403, 'a different Content-Length must not match the signature');
  },
);

test('signed download URL serves the object as an attachment', { skip }, async () => {
  const { key } = await service.upload({
    organizationId: ORG,
    kind: 'export',
    file: { buffer: PDF, filename: 'out.pdf', contentType: 'application/pdf' },
  });
  const { url } = await service.createDownloadUrl({
    organizationId: ORG,
    key,
    filename: 'Out Report.pdf',
  });
  const res = await fetch(url);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /^attachment; filename="Out_Report\.pdf"$/);
  assert.equal(Buffer.from(await res.arrayBuffer()).equals(PDF), true);
});

test('another organization cannot reach the object by key', { skip }, async () => {
  const { key } = await service.upload({
    organizationId: ORG,
    kind: 'export',
    file: { buffer: PDF, filename: 'x.pdf', contentType: 'application/pdf' },
  });
  await assert.rejects(
    () => service.download({ organizationId: 'c'.repeat(24), key }),
    (e) => e.code === 'FORBIDDEN',
  );
});

after(() => {});
