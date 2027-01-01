export function publicAssetUrl(
  relativePath: string,
  baseUrl: string = import.meta.env.BASE_URL || '/',
): string {
  const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const cleanPath = relativePath.replace(/^\/+/, '');
  return `${normalizedBase}${cleanPath}`;
}
