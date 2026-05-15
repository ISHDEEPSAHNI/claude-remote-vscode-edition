import { describe, it, expect } from 'vitest';
import { generateSalt, hashPin, verifyPin, validatePinFormat } from './pin.js';

describe('pin', () => {
  it('validates 4-digit format', () => {
    expect(validatePinFormat('1234')).toBe(true);
    expect(validatePinFormat('12345')).toBe(false);
    expect(validatePinFormat('123')).toBe(false);
    expect(validatePinFormat('abcd')).toBe(false);
    expect(validatePinFormat('')).toBe(false);
  });

  it('hashes deterministically with the same salt', () => {
    const salt = generateSalt();
    const h1 = hashPin('1234', salt);
    const h2 = hashPin('1234', salt);
    expect(h1).toBe(h2);
  });

  it('different salts produce different hashes', () => {
    const h1 = hashPin('1234', generateSalt());
    const h2 = hashPin('1234', generateSalt());
    expect(h1).not.toBe(h2);
  });

  it('verifies correctly', () => {
    const salt = generateSalt();
    const hash = hashPin('1234', salt);
    expect(verifyPin('1234', salt, hash)).toBe(true);
    expect(verifyPin('5678', salt, hash)).toBe(false);
  });
});
