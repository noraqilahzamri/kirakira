/* Split Receipt – receipt history in IndexedDB (on this device only). */
(function (root) {
  'use strict';

  var DB_NAME = 'split-receipt';
  var STORE = 'receipts';
  var opening = null;

  function open() {
    if (opening) return opening;
    opening = new Promise(function (resolve, reject) {
      if (!root.indexedDB) { reject(new Error('IndexedDB not available')); return; }
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        var store = req.result.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { opening = null; reject(req.error); };
    });
    return opening;
  }

  function run(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, mode);
        var result = fn(tx.objectStore(STORE));
        tx.oncomplete = function () { resolve(result && 'result' in result ? result.result : undefined); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error); };
      });
    });
  }

  /** All saved receipts, newest first. */
  function list() {
    return run('readonly', function (s) { return s.getAll(); }).then(function (all) {
      return (all || []).sort(function (a, b) { return (b.updatedAt || 0) - (a.updatedAt || 0); });
    });
  }

  function get(id) { return run('readonly', function (s) { return s.get(id); }); }
  function put(record) { return run('readwrite', function (s) { return s.put(record); }); }
  function remove(id) { return run('readwrite', function (s) { return s.delete(id); }); }

  root.ReceiptDB = { list: list, get: get, put: put, remove: remove };
})(window);
