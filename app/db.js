/*
 * Storage. Everything lives in this browser's IndexedDB; nothing goes to a server.
 *
 *   courses : { id, name, created, facts, plan, sets: [setId...], reference }
 *   files   : { id, courseId, path, kind, size, text?, blob }      (course materials from the zip)
 *   sets    : { id, courseId, title, order, intro?, timed?, problems: [...] }
 *   work    : { key: `${setId}__${pid}`, courseId, attempts, help, feedback, errType, cleared, score, pad }
 *   timers  : { setId, start }
 *   kv      : { k, v }                                              (settings: API key, model)
 */
(function () {
  const NAME = "exam-prep-system", VERSION = 1;
  let dbp;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(NAME, VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        d.createObjectStore("courses", { keyPath: "id" });
        d.createObjectStore("files", { keyPath: "id" }).createIndex("course", "courseId");
        d.createObjectStore("sets", { keyPath: "id" }).createIndex("course", "courseId");
        d.createObjectStore("work", { keyPath: "key" }).createIndex("course", "courseId");
        d.createObjectStore("timers", { keyPath: "setId" });
        d.createObjectStore("kv", { keyPath: "k" });
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }

  const wrap = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

  async function tx(store, mode, fn) {
    const d = await open();
    const t = d.transaction(store, mode);
    const out = fn(t.objectStore(store));
    await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); });
    return out instanceof IDBRequest ? out.result : out;
  }

  const DB = {
    get: (store, key) => open().then(d => wrap(d.transaction(store).objectStore(store).get(key))),
    all: (store) => open().then(d => wrap(d.transaction(store).objectStore(store).getAll())),
    byCourse: (store, courseId) => open().then(d => wrap(d.transaction(store).objectStore(store).index("course").getAll(courseId))),
    put: (store, val) => tx(store, "readwrite", s => s.put(val)),
    putMany: (store, vals) => tx(store, "readwrite", s => vals.forEach(v => s.put(v))),
    del: (store, key) => tx(store, "readwrite", s => s.delete(key)),

    async setting(k, v) {
      if (v === undefined) { const r = await DB.get("kv", k); return r ? r.v : undefined; }
      return DB.put("kv", { k, v });
    },

    uid: (p = "") => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7),

    async deleteCourse(id) {
      // read first: awaiting anything inside the transaction below would let it auto-commit
      const sets = await DB.byCourse("sets", id).catch(() => []);
      const d = await open();
      const t = d.transaction(["courses", "files", "sets", "work", "timers"], "readwrite");
      t.objectStore("courses").delete(id);
      sets.forEach(s => t.objectStore("timers").delete(s.id));
      for (const st of ["files", "sets", "work"]) {
        const idx = t.objectStore(st).index("course");
        idx.openKeyCursor(IDBKeyRange.only(id)).onsuccess = e => { const c = e.target.result; if (c) { t.objectStore(st).delete(c.primaryKey); c.continue(); } };
      }
      return new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); });
    },

    // One-file backup of a course: everything, including the original materials.
    async exportCourse(id) {
      const course = await DB.get("courses", id);
      const [files, sets, work] = await Promise.all(["files", "sets", "work"].map(s => DB.byCourse(s, id)));
      const timers = (await Promise.all(sets.map(s => DB.get("timers", s.id)))).filter(Boolean);
      const b64 = blob => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
      const filesOut = await Promise.all(files.map(async f => ({ ...f, blob: f.blob ? await b64(f.blob) : null })));
      return { app: "exam-prep-system", version: 1, exported: new Date().toISOString(), course, files: filesOut, sets, work, timers };
    },

    async importCourse(data) {
      if (!data || data.app !== "exam-prep-system" || !data.course) throw new Error("That file isn't an Exam Prep backup.");
      const existing = await DB.get("courses", data.course.id);
      if (existing) throw new Error(`"${existing.name}" is already in your library. Delete it first to restore this backup.`);
      const unb64 = async u => (u ? (await fetch(u)).blob() : null);
      const files = await Promise.all((data.files || []).map(async f => ({ ...f, blob: await unb64(f.blob) })));
      await DB.put("courses", data.course);
      if (files.length) await DB.putMany("files", files);
      if (data.sets?.length) await DB.putMany("sets", data.sets);
      if (data.work?.length) await DB.putMany("work", data.work);
      if (data.timers?.length) await DB.putMany("timers", data.timers);
      return data.course;
    },

    async usage() {
      if (!navigator.storage?.estimate) return null;
      return navigator.storage.estimate();
    },
  };

  // Ask the browser not to evict this site's data under storage pressure.
  if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});

  window.DB = DB;
})();
