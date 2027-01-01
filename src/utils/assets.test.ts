import { describe, expect, it } from 'vitest';
import { publicAssetUrl } from './assets';

describe('publicAssetUrl', () => {
  it('resolves public assets relative to /chess-for-free/ base path', () => {
    expect(publicAssetUrl('logo-mark.png', '/chess-for-free/')).toBe(
      '/chess-for-free/logo-mark.png',
    );
    expect(publicAssetUrl('/logo-wordmark-dark.png', '/chess-for-free/')).toBe(
      '/chess-for-free/logo-wordmark-dark.png',
    );
    expect(publicAssetUrl('pieces/cburnett/wK.svg', '/chess-for-free')).toBe(
      '/chess-for-free/pieces/cburnett/wK.svg',
    );
  });
});
