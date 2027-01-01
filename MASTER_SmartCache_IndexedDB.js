/* ============================================================================
 * EZA DIGITAL - MASTER LMS SMART CACHE — IndexedDB Module V1.1
 * Browser-side structured-data cache. No authentication tokens are stored.
 * ========================================================================= */
(function (global) {
  'use strict';

  const DB_NAME = 'MASTER_LMS_LOCAL_DB';
  const DB_VERSION = 3;
  const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
  const SCHEMA_VERSION = 2;

  const STORES = [
    'app_meta', 'dashboard', 'materi', 'tugas', 'evaluasi', 'user_private'
  ];
  const DATA_STORES = new Set([
    'dashboard', 'materi', 'tugas', 'evaluasi', 'user_private'
  ]);

  let dbPromise = null;

  function normalizePart(value) {
    return String(value == null || value === '' ? '_' : value)
      .trim()
      .replace(/\|/g, '_');
  }

  function buildScope(input) {
    if (!input || !input.userId || !input.role) {
      throw new Error('MASTER LMS Smart Cache: userId dan role wajib tersedia.');
    }
    return {
      userId: normalizePart(input.userId),
      role: normalizePart(input.role).toUpperCase(),
      taId: normalizePart(input.taId),
      classId: normalizePart(input.classId),
      subjectId: normalizePart(input.subjectId)
    };
  }

  function scopeId(scope) {
    return [
      scope.userId, scope.role, scope.taId, scope.classId, scope.subjectId
    ].join('|');
  }

  function makeCacheKey(scope, moduleName, itemKey) {
    return [
      scopeId(scope),
      normalizePart(moduleName).toUpperCase(),
      normalizePart(itemKey)
    ].join('|');
  }

  function openDatabase() {
    if (dbPromise) return dbPromise;

    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) {
        reject(new Error('Browser tidak mendukung IndexedDB.'));
        dbPromise = null;
        return;
      }

      let settled = false;
      const request = global.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = function (event) {
        const database = event.target.result;
        const tx = event.target.transaction;

        STORES.forEach(function (storeName) {
          const store = database.objectStoreNames.contains(storeName)
            ? tx.objectStore(storeName)
            : database.createObjectStore(storeName, {
                keyPath: storeName === 'app_meta' ? 'key' : 'cacheKey'
              });

          if (storeName !== 'app_meta') {
            [
              ['userScope', 'userScope'],
              ['userIdentity', 'userIdentity'],
              ['expiresAt', 'expiresAt'],
              ['moduleName', 'moduleName']
            ].forEach(function (definition) {
              const indexName = definition[0];
              const keyPath = definition[1];
              if (!store.indexNames.contains(indexName)) {
                store.createIndex(indexName, keyPath, { unique: false });
              }
            });
          }
        });
      };

      request.onsuccess = function () {
        const database = request.result;
        database.onversionchange = function () {
          database.close();
          dbPromise = null;
        };
        settled = true;
        resolve(database);
      };

      request.onerror = function () {
        if (settled) return;
        dbPromise = null;
        reject(request.error || new Error('Gagal membuka IndexedDB MASTER LMS.'));
      };

      request.onblocked = function () {
        console.warn(
          '[MASTER LMS Smart Cache] Upgrade tertahan. Tutup tab MASTER LMS lain lalu muat ulang.'
        );
      };
    });

    dbPromise.catch(function () {
      dbPromise = null;
    });
    return dbPromise;
  }

  function transaction(storeNames, mode, callback) {
    return openDatabase().then(function (database) {
      return new Promise(function (resolve, reject) {
        let tx;
        try {
          tx = database.transaction(storeNames, mode);
        } catch (error) {
          reject(error);
          return;
        }

        let result;
        let callbackError = null;
        try {
          result = callback(tx);
        } catch (error) {
          callbackError = error;
          try { tx.abort(); } catch (_) {}
        }

        tx.oncomplete = function () {
          if (callbackError) reject(callbackError);
          else resolve(result);
        };
        tx.onerror = function () {
          reject(tx.error || callbackError ||
            new Error('Transaksi IndexedDB gagal.'));
        };
        tx.onabort = function () {
          reject(tx.error || callbackError ||
            new Error('Transaksi IndexedDB dibatalkan.'));
        };
      });
    });
  }

  function requestResult(request) {
    return new Promise(function (resolve, reject) {
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () {
        reject(request.error || new Error('Operasi IndexedDB gagal.'));
      };
    });
  }

  function resolveTtl(options) {
    if (!options || !Object.prototype.hasOwnProperty.call(options, 'ttlMs')) {
      return DEFAULT_TTL_MS;
    }
    const ttl = Number(options.ttlMs);
    if (!Number.isFinite(ttl) || ttl < 0) {
      throw new Error('ttlMs harus berupa angka nol atau lebih.');
    }
    return ttl;
  }

  async function put(storeName, scopeInput, itemKey, data, options) {
    if (!DATA_STORES.has(storeName)) {
      throw new Error('Object Store tidak diizinkan: ' + storeName);
    }
    if (typeof data === 'undefined') {
      throw new Error('Data cache tidak boleh undefined.');
    }

    const scope = buildScope(scopeInput);
    const now = Date.now();
    const ttl = resolveTtl(options);
    const record = {
      cacheKey: makeCacheKey(scope, storeName, itemKey),
      userScope: scopeId(scope),
      userIdentity: scope.userId + '|' + scope.role,
      userId: scope.userId,
      role: scope.role,
      taId: scope.taId,
      classId: scope.classId,
      subjectId: scope.subjectId,
      moduleName: storeName,
      itemKey: normalizePart(itemKey),
      data: data,
      savedAt: now,
      lastSync: now,
      expiresAt: now + ttl,
      schemaVersion: SCHEMA_VERSION
    };

    await transaction([storeName], 'readwrite', function (tx) {
      tx.objectStore(storeName).put(record);
    });

    return {
      saved: true,
      savedAt: record.savedAt,
      expiresAt: record.expiresAt
    };
  }

  async function get(storeName, scopeInput, itemKey, options) {
    if (!DATA_STORES.has(storeName)) {
      throw new Error('Object Store tidak diizinkan: ' + storeName);
    }

    const scope = buildScope(scopeInput);
    const key = makeCacheKey(scope, storeName, itemKey);
    const record = await transaction([storeName], 'readonly', function (tx) {
      return requestResult(tx.objectStore(storeName).get(key));
    });

    if (!record) return null;

    if (record.userScope !== scopeId(scope) ||
        record.userId !== scope.userId ||
        record.role !== scope.role) {
      return null;
    }

    const expired = !Number.isFinite(record.expiresAt) ||
      Date.now() >= record.expiresAt;
    if (expired && !(options && options.allowExpired === true)) return null;

    return {
      data: record.data,
      savedAt: record.savedAt,
      lastSync: record.lastSync,
      expiresAt: record.expiresAt,
      expired: expired,
      schemaVersion: record.schemaVersion
    };
  }

  async function remove(storeName, scopeInput, itemKey) {
    if (!DATA_STORES.has(storeName)) {
      throw new Error('Object Store tidak diizinkan: ' + storeName);
    }
    const scope = buildScope(scopeInput);
    const key = makeCacheKey(scope, storeName, itemKey);
    await transaction([storeName], 'readwrite', function (tx) {
      tx.objectStore(storeName).delete(key);
    });
    return true;
  }

  async function clearUser(scopeInput) {
    const scope = buildScope(scopeInput);
    const identity = scope.userId + '|' + scope.role;

    await transaction(Array.from(DATA_STORES), 'readwrite', function (tx) {
      DATA_STORES.forEach(function (storeName) {
        const store = tx.objectStore(storeName);
        const index = store.index('userIdentity');
        const request = index.openCursor(global.IDBKeyRange.only(identity));
        request.onsuccess = function () {
          const cursor = request.result;
          if (!cursor) return;
          cursor.delete();
          cursor.continue();
        };
      });
    });
    return true;
  }

  async function clearModule(storeName, scopeInput) {
    if (!DATA_STORES.has(storeName)) {
      throw new Error('Object Store tidak diizinkan: ' + storeName);
    }
    const scope = buildScope(scopeInput);

    await transaction([storeName], 'readwrite', function (tx) {
      const store = tx.objectStore(storeName);
      const index = store.index('userScope');
      const request = index.openCursor(global.IDBKeyRange.only(scopeId(scope)));
      request.onsuccess = function () {
        const cursor = request.result;
        if (!cursor) return;
        cursor.delete();
        cursor.continue();
      };
    });
    return true;
  }

  async function clearExpired() {
    const storeNames = Array.from(DATA_STORES);
    const now = Date.now();

    await transaction(storeNames, 'readwrite', function (tx) {
      storeNames.forEach(function (storeName) {
        const index = tx.objectStore(storeName).index('expiresAt');
        const request = index.openCursor(global.IDBKeyRange.upperBound(now));
        request.onsuccess = function () {
          const cursor = request.result;
          if (!cursor) return;
          cursor.delete();
          cursor.continue();
        };
      });
    });
    return true;
  }

  async function setMeta(key, value) {
    await transaction(['app_meta'], 'readwrite', function (tx) {
      tx.objectStore('app_meta').put({
        key: String(key), value: value, updatedAt: Date.now()
      });
    });
    return true;
  }

  async function getMeta(key) {
    const record = await transaction(['app_meta'], 'readonly', function (tx) {
      return requestResult(tx.objectStore('app_meta').get(String(key)));
    });
    return record ? record.value : null;
  }

  async function clearAll() {
    await transaction(STORES.slice(), 'readwrite', function (tx) {
      STORES.forEach(function (storeName) {
        tx.objectStore(storeName).clear();
      });
    });
    return true;
  }

  // Pembersihan berkala hanya menghapus record yang sudah melewati expiresAt.
  let cleanupRunning = false;
  let lastCleanupAt = 0;
  async function runScheduledCleanup(force) {
    const now = Date.now();
    if (cleanupRunning || (!force && now - lastCleanupAt < 30 * 60 * 1000)) return false;
    cleanupRunning = true;
    try { await clearExpired(); lastCleanupAt = Date.now(); return true; }
    catch (error) { console.warn('[MASTER LMS Smart Cache] Cleanup gagal:', error); return false; }
    finally { cleanupRunning = false; }
  }
  // Jangan menahan bootstrap aplikasi karena cleanup berjalan di latar.
  global.setTimeout(function () { runScheduledCleanup(false); }, 15000);
  global.addEventListener('online', function () { runScheduledCleanup(false); });
  global.addEventListener('visibilitychange', function () { if (global.document && global.document.visibilityState === 'visible') runScheduledCleanup(false); });

  global.LENTERASmartCache = Object.freeze({
    DB_NAME: DB_NAME,
    DB_VERSION: DB_VERSION,
    DEFAULT_TTL_MS: DEFAULT_TTL_MS,
    STORES: STORES.slice(),
    open: openDatabase,
    buildScope: buildScope,
    put: put,
    get: get,
    remove: remove,
    clearModule: clearModule,
    clearUser: clearUser,
    clearExpired: clearExpired,
    runScheduledCleanup: runScheduledCleanup,
    setMeta: setMeta,
    getMeta: getMeta,
    clearAll: clearAll
  });
})(window);
