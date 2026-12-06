// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createLocalStorageDriver } from '../lib/storageDriver';
import type { Product } from '../types';

// Mock storage.ts — each function is a vi.fn()
vi.mock('../lib/storage', () => ({
  loadProductIndex: vi.fn(() => [{ id: 'p1', name: 'Test', updatedAt: '2025-01-01' }]),
  loadProduct: vi.fn((id) => ({ id, name: 'Loaded Product' })),
  saveProduct: vi.fn(),
  saveProductImmediate: vi.fn(),
  deleteProduct: vi.fn(),
  loadPreferences: vi.fn(() => ({ exportName: 'Alice' })),
  writePreferences: vi.fn(),
  getWorkspaceId: vi.fn(() => 'ws-uuid-123'),
  flushPendingSaves: vi.fn(),
  cancelPendingSaves: vi.fn(),
  onSaveError: vi.fn(),
  migrateToV2: vi.fn((p) => p),
}));

// Mock firebase.ts — prevent real Firebase initialization
vi.mock('../lib/firebase', () => ({
  getDb: (() => { const d = null; return () => d; })(),
  auth: null,
  isFirebaseAvailable: false,
  functionsInstance: null,
}));

// Mock callables.ts — replaces the previous four lazy callable getters.
// Each wrapper rejects synchronously when invoked; tests don't trigger
// any of these paths but the mock must exist for module resolution.
vi.mock('../lib/callables', () => ({
  callSendInvitationEmail: vi.fn(() => Promise.reject(new Error('Firebase Functions not initialized.'))),
  callClaimPendingInvitations: vi.fn(() => Promise.reject(new Error('Firebase Functions not initialized.'))),
  callRevokeInvite: vi.fn(() => Promise.reject(new Error('Firebase Functions not initialized.'))),
  callResendInvite: vi.fn(() => Promise.reject(new Error('Firebase Functions not initialized.'))),
}));

// Mock firebase/firestore — prevent import errors
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  getDoc: vi.fn(),
  setDoc: vi.fn(),
  deleteDoc: vi.fn(),
  getDocs: vi.fn(),
  collection: vi.fn(),
  onSnapshot: vi.fn(),
  serverTimestamp: vi.fn(),
}));

import * as storage from '../lib/storage';

beforeEach(() => {
  vi.clearAllMocks();
});

// ── LocalStorageDriver ────────────────────────────────────────────

describe('createLocalStorageDriver', () => {
  it('has mode "local"', () => {
    const driver = createLocalStorageDriver();
    expect(driver.mode).toBe('local');
  });

  it('loadProductIndex loads full product data for each index entry', async () => {
    const driver = createLocalStorageDriver();
    const result = await driver.loadProductIndex();
    expect(storage.loadProductIndex).toHaveBeenCalledOnce();
    // Loads each product via loadProduct (uniform with cloud driver)
    expect(storage.loadProduct).toHaveBeenCalledWith('p1', undefined, false);
    expect(result).toEqual([{ id: 'p1', name: 'Loaded Product' }]);
  });

  it('loadProductIndex filters out null products', async () => {
    vi.mocked(storage.loadProduct).mockReturnValueOnce(null);
    const driver = createLocalStorageDriver();
    const result = await driver.loadProductIndex();
    expect(result).toEqual([]);
  });

  it('loadProduct delegates with id and returns a promise', async () => {
    const driver = createLocalStorageDriver();
    const result = await driver.loadProduct('abc');
    expect(storage.loadProduct).toHaveBeenCalledWith('abc');
    expect(result).toEqual({ id: 'abc', name: 'Loaded Product' });
  });

  it('createProduct delegates to saveProductImmediate', async () => {
    const driver = createLocalStorageDriver();
    // Only the id is read on these driver paths.
    const product = { id: 'p1', name: 'New Product' } as unknown as Product;
    await driver.createProduct(product);
    expect(storage.saveProductImmediate).toHaveBeenCalledWith(product);
  });

  it('saveProduct delegates and returns a resolved promise', async () => {
    const driver = createLocalStorageDriver();
    // Only the id is read on these driver paths.
    const product = { id: 'p1', name: 'Save Me' } as unknown as Product;
    await driver.saveProduct(product);
    expect(storage.saveProduct).toHaveBeenCalledWith(product);
  });

  it('saveProductImmediate delegates and returns a resolved promise', async () => {
    const driver = createLocalStorageDriver();
    // Only the id is read on these driver paths.
    const product = { id: 'p1', name: 'Save Now' } as unknown as Product;
    await driver.saveProductImmediate(product);
    expect(storage.saveProductImmediate).toHaveBeenCalledWith(product);
  });

  it('deleteProduct delegates with id', async () => {
    const driver = createLocalStorageDriver();
    await driver.deleteProduct('xyz');
    expect(storage.deleteProduct).toHaveBeenCalledWith('xyz');
  });

  it('loadPreferences delegates and returns a promise', async () => {
    const driver = createLocalStorageDriver();
    const result = await driver.loadPreferences();
    expect(storage.loadPreferences).toHaveBeenCalledOnce();
    expect(result).toEqual({ exportName: 'Alice' });
  });

  it('writePreferences delegates', () => {
    const driver = createLocalStorageDriver();
    const entries = [{ path: ['exportName'], value: 'Bob' }];
    driver.writePreferences(entries);
    expect(storage.writePreferences).toHaveBeenCalledWith(entries);
  });

  it('getWorkspaceId delegates', () => {
    const driver = createLocalStorageDriver();
    expect(driver.getWorkspaceId()).toBe('ws-uuid-123');
    expect(storage.getWorkspaceId).toHaveBeenCalledOnce();
  });

  it('flushPendingSaves delegates', () => {
    const driver = createLocalStorageDriver();
    driver.flushPendingSaves();
    expect(storage.flushPendingSaves).toHaveBeenCalledOnce();
  });

  it('cancelPendingSaves delegates', () => {
    const driver = createLocalStorageDriver();
    driver.cancelPendingSaves();
    expect(storage.cancelPendingSaves).toHaveBeenCalledOnce();
  });

  it('onSaveError delegates', () => {
    const driver = createLocalStorageDriver();
    const cb = vi.fn();
    driver.onSaveError(cb);
    expect(storage.onSaveError).toHaveBeenCalledWith(cb);
  });

  it('onProductChange returns a no-op unsubscribe function', () => {
    const driver = createLocalStorageDriver();
    const cb = vi.fn();
    const unsub = driver.onProductChange('p1', cb);
    expect(typeof unsub).toBe('function');
    unsub();
    expect(cb).not.toHaveBeenCalled();
  });

  it('tearDownListeners is a safe no-op (audit L3)', () => {
    const driver = createLocalStorageDriver();
    expect(() => driver.tearDownListeners()).not.toThrow();
    expect(() => driver.tearDownListeners()).not.toThrow();
  });
});
