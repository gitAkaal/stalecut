import { availableParallelism } from "node:os";
import { Worker, parentPort } from "node:worker_threads";
import { parseJob } from "./job.mjs";
import { createParser } from "./parser.mjs";

const FILES_PER_WORKER = 25;
const BATCH = 8;
// A worker runs this same program (the launcher starts it as argv[1]); cli.mjs hands worker threads to `serveJobs`.
const PROGRAM = process.argv[1];

/** Parses `jobs` on a pool of worker threads (cores - 1, fewer for few files). Results come back in any order. */
export function runJobs(jobs) {
  if (!jobs.length) return Promise.resolve([]);
  const size = Math.max(1, Math.min(availableParallelism() - 1, Math.ceil(jobs.length / FILES_PER_WORKER)));
  const results = [];
  let next = 0;
  return new Promise((resolve, reject) => {
    const workers = [];
    const finish = (error) => {
      workers.forEach((w) => w.terminate());
      if (error) reject(error);
      else resolve(results);
    };
    const feed = (worker) => {
      if (next < jobs.length) worker.postMessage(jobs.slice(next, (next += BATCH)));
      else if (results.length === jobs.length) finish();
    };
    for (let i = 0; i < size; i++) {
      const worker = new Worker(PROGRAM, { workerData: "parse" });
      worker.on("message", (message) => {
        if (message.error) return finish(new Error(message.error));
        results.push(...message.results);
        feed(worker);
      });
      worker.on("error", finish);
      workers.push(worker);
      feed(worker);
    }
  });
}

/** The worker side: parses each batch of jobs it is sent. */
export async function serveJobs() {
  const parse = await createParser();
  parentPort.on("message", async (batch) => {
    try {
      const results = [];
      for (const job of batch) results.push(await parseJob(job, parse));
      parentPort.postMessage({ results });
    } catch (error) {
      parentPort.postMessage({ error: error.message });
    }
  });
}
