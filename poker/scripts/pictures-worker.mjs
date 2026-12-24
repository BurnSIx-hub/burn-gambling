// Поток для pictures.mjs: { id, job, args } → { id, result } или { id, error }.
import * as jobs from "./pictures.mjs";

self.onmessage = async ({ data: { id, job, args } }) => {
  try { self.postMessage({ id, result: await jobs[job](...args) }); }
  catch (err) { self.postMessage({ id, error: String(err?.message ?? err) }); }
};
