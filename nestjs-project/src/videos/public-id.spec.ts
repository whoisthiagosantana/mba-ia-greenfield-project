import { generatePublicId } from './public-id';

describe('generatePublicId', () => {
  it('should produce 11 base64url characters', () => {
    expect(generatePublicId()).toMatch(/^[A-Za-z0-9_-]{11}$/);
  });

  it('should produce a different value on each call', () => {
    const ids = new Set(Array.from({ length: 1000 }, generatePublicId));

    expect(ids.size).toBe(1000);
  });
});
