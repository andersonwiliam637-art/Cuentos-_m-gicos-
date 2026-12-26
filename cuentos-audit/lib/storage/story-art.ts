import 'server-only';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

let client: S3Client | undefined;

function storageConfig() {
  const region = process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION;
  const bucket = process.env.STORY_ART_BUCKET;
  if (!region || !bucket) throw new Error('AWS_STORY_STORAGE_NOT_CONFIGURED');
  return { region, bucket };
}

function getS3Client() {
  if (client) return client;
  client = new S3Client({ region: storageConfig().region });
  return client;
}

function assertStoryArtKey(key: string) {
  const valid = /^[0-9a-f-]{36}\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.png$/i.test(key);
  if (!valid) throw new Error('INVALID_STORY_ART_KEY');
}

export async function uploadStoryArt(key: string, image: Buffer) {
  assertStoryArtKey(key);
  if (image.byteLength < 8 || image.byteLength > 12 * 1024 * 1024) {
    throw new Error('STORY_ART_SIZE_OUT_OF_RANGE');
  }

  const { bucket } = storageConfig();
  await getS3Client().send(new PutObjectCommand({
    Bucket: bucket,
    Key: key,
    Body: image,
    ContentType: 'image/png',
    CacheControl: 'private, max-age=0, no-store',
  }));
}

export async function getStoryArtUrl(key: string) {
  assertStoryArtKey(key);
  const { bucket } = storageConfig();
  return getSignedUrl(
    getS3Client(),
    new GetObjectCommand({ Bucket: bucket, Key: key }),
    { expiresIn: 900 },
  );
}
