import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { config } from '../config/index.js';
import { logger } from './logger.js';

const Bucket = config.minio.bucket;

const client = new S3Client({
  endpoint: config.minio.endpoint,
  region: 'us-east-1',
  forcePathStyle: true,
  credentials: { accessKeyId: config.minio.accessKey, secretAccessKey: config.minio.secretKey },
  requestChecksumCalculation: 'WHEN_REQUIRED',
  responseChecksumValidation: 'WHEN_REQUIRED',
  requestHandler: { connectionTimeout: 3000, httpAgent: { maxSockets: 200 } },
});

export const checkBucket = (signal) => client.send(new HeadBucketCommand({ Bucket }), { abortSignal: signal });

export async function ensureBucket() {
  try {
    await checkBucket();
  } catch (error) {
    if (error.$metadata?.httpStatusCode !== 404) throw error;
    await client.send(new CreateBucketCommand({ Bucket })).catch((createError) => {
      if (createError.name !== 'BucketAlreadyOwnedByYou') throw createError;
    });
  }
}

export const putObject = (Key, Body, ContentType) =>
  new Upload({ client, params: { Bucket, Key, Body, ContentType }, queueSize: 2 }).done();

export async function statObject(Key) {
  try {
    const head = await client.send(new HeadObjectCommand({ Bucket, Key }));
    return { size: head.ContentLength, mime: head.ContentType, etag: head.ETag };
  } catch (error) {
    if (error.$metadata?.httpStatusCode === 404) return null;
    throw error;
  }
}

export async function getObjectStream(Key, range) {
  const Range = range && `bytes=${range.start}-${range.end}`;
  const object = await client.send(new GetObjectCommand({ Bucket, Key, Range }));
  return object.Body;
}

export async function removeObject(Key) {
  if (!Key) return;
  try {
    await client.send(new DeleteObjectCommand({ Bucket, Key }));
  } catch (error) {
    logger.error({ err: error, objectKey: Key }, 'cannot remove object');
  }
}

export const closeStorage = () => client.destroy();
