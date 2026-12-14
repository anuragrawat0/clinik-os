export function isStorageOrigin(value: string): boolean {
  return /^https?:\/\/[^/?#\\@\s]+\/?$/.test(value) && URL.canParse(value);
}

export function isStorageBucket(value: string): boolean {
  return value.length >= 3 && value.length <= 63 && /^[a-z\d][a-z\d-]*[a-z\d]$/.test(value);
}

export function storageProxyConfig(env: Record<string, string | undefined>) {
  const { STORAGE_INTERNAL_ORIGIN: origin = '', STORAGE_BUCKET: bucket = '' } = env;
  const invalidFields: string[] = [];
  if (!isStorageOrigin(origin)) invalidFields.push('STORAGE_INTERNAL_ORIGIN');
  if (!isStorageBucket(bucket)) invalidFields.push('STORAGE_BUCKET');
  if (invalidFields.length) throw new Error(invalidFields.join(', '));
  return { origin, bucket };
}
