import { describe, it, expect, beforeEach } from 'vitest';
import { clearSession, loadSession, saveSession } from './session.js';

describe('local browser session store', () => {
  beforeEach(async () => {
    await clearSession();
  });

  it('returns null when no statement session is saved', async () => {
    expect(await loadSession()).toBeNull();
  });

  it('saves, restores, and clears the active statement session', async () => {
    const bytes = new Uint8Array([80, 75, 3, 4, 10, 20]);
    const settings = { headerRow: 4, mapping: { date: 0 }, decimal: ',', dateOrder: 'dmy', fallbackYear: 2026 };
    expect(await saveSession({ fileName: 'statement.xlsx', bytes, sheetName: 'Mutasi', settings })).toBe(true);

    const loaded = await loadSession();
    expect(loaded).toMatchObject({
      fileName: 'statement.xlsx',
      sheetName: 'Mutasi',
      settings,
    });
    expect(loaded.bytes).toEqual(bytes);
    expect(typeof loaded.savedAt).toBe('number');

    await clearSession();
    expect(await loadSession()).toBeNull();
  });
});
