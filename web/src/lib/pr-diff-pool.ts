import type { ParsedDiff, Token } from "./pr-diff";
import type { WorkerRequest, WorkerResponse } from "./pr-diff-worker";

export type ParseInput = {
  key: string;
  path: string;
  patch?: string | null;
  oldText?: string;
  newText?: string;
  ignoreWhitespace?: boolean;
  priority?: "high" | "low";
};

type Priority = "high" | "low";
type RequestBody = DistributiveOmit<WorkerRequest, "id">;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

type Job = {
  body: RequestBody;
  priority: Priority;
  cacheKey: string | null;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
};

type Runner = {
  busy: boolean;
  run: (request: WorkerRequest) => Promise<WorkerResponse>;
  terminate: () => void;
};

const MAX_CACHE_ENTRIES = 150;

const cache = new Map<string, ParsedDiff>();
const inFlight = new Map<string, { promise: Promise<ParsedDiff>; job: Job }>();
const highQueue: Job[] = [];
const lowQueue: Job[] = [];
const runners: Runner[] = [];

let workersEnabled = typeof Worker !== "undefined";
let nextId = 1;

function maxRunners(): number {
  if (!workersEnabled) {
    return 1;
  }

  const cores =
    typeof navigator !== "undefined" && navigator.hardwareConcurrency
      ? navigator.hardwareConcurrency
      : 4;

  return Math.min(6, Math.max(2, cores - 1));
}

/** Starts a runner backed by a module worker. */
function createWorkerRunner(): Runner {
  const worker = new Worker(new URL("./pr-diff-worker.ts", import.meta.url), { type: "module" });
  let pending: {
    id: number;
    resolve: (response: WorkerResponse) => void;
    reject: (error: Error) => void;
  } | null = null;

  worker.onmessage = (event: MessageEvent<WorkerResponse>): void => {
    if (pending && pending.id === event.data.id) {
      const current = pending;
      pending = null;
      current.resolve(event.data);
    }
  };
  worker.onerror = (event): void => {
    const current = pending;
    pending = null;
    current?.reject(new Error(event.message || "diff worker failed"));
  };

  return {
    busy: false,
    run: (request) =>
      new Promise<WorkerResponse>((resolve, reject) => {
        pending = { id: request.id, resolve, reject };
        worker.postMessage(request);
      }),
    terminate: () => worker.terminate(),
  };
}

/** Starts a runner that executes the worker code on the main thread, for environments without Worker. */
function createMainThreadRunner(): Runner {
  return {
    busy: false,
    run: async (request) => {
      const { handleRequest } = await import("./pr-diff-worker");

      return handleRequest(request);
    },
    terminate: () => undefined,
  };
}

function nextJob(): Job | undefined {
  return highQueue.shift() ?? lowQueue.shift();
}

/** Hands queued jobs to idle runners, starting new runners up to the limit. */
function pump(): void {
  while (highQueue.length + lowQueue.length > 0) {
    let runner = runners.find((candidate) => !candidate.busy);

    if (!runner && runners.length < maxRunners()) {
      runner = workersEnabled ? createWorkerRunner() : createMainThreadRunner();
      runners.push(runner);
    }
    if (!runner) {
      return;
    }

    const job = nextJob() as Job;
    runner.busy = true;
    void execute(runner, job);
  }
}

/** Runs one job on a runner, replacing the runner if it crashed. */
async function execute(runner: Runner, job: Job): Promise<void> {
  try {
    const response = await runner.run({ ...job.body, id: nextId++ } as WorkerRequest);

    if (response.ok) {
      job.resolve(response.result);
    } else {
      job.reject(new Error(response.error));
    }
  } catch (error) {
    runner.terminate();
    runners.splice(runners.indexOf(runner), 1);
    job.reject(error instanceof Error ? error : new Error(String(error)));
  } finally {
    runner.busy = false;
    pump();
  }
}

function enqueue(job: Job): void {
  (job.priority === "high" ? highQueue : lowQueue).push(job);
  pump();
}

/** Moves a still-queued low priority job to the high priority queue. */
function promote(job: Job): void {
  const index = lowQueue.indexOf(job);

  if (index >= 0) {
    lowQueue.splice(index, 1);
    job.priority = "high";
    highQueue.push(job);
  }
}

function remember(key: string, value: ParsedDiff): void {
  cache.delete(key);
  cache.set(key, value);

  if (cache.size > MAX_CACHE_ENTRIES) {
    cache.delete(cache.keys().next().value as string);
  }
}

/** Parses a file diff off the main thread, with an LRU cache and in-flight de-duplication keyed by `key` and the whitespace option. */
export function parseFileDiff(input: ParseInput): Promise<ParsedDiff> {
  const ignore = input.ignoreWhitespace ?? false;
  const cacheKey = `${input.key}:${ignore}`;
  const priority = input.priority ?? "high";

  const cached = cache.get(cacheKey);
  if (cached) {
    remember(cacheKey, cached);

    return Promise.resolve(cached);
  }

  const running = inFlight.get(cacheKey);
  if (running) {
    if (priority === "high") {
      promote(running.job);
    }

    return running.promise;
  }

  let job!: Job;
  const promise = new Promise<ParsedDiff>((resolve, reject) => {
    job = {
      body: {
        type: "parse",
        path: input.path,
        patch: input.patch,
        oldText: input.oldText,
        newText: input.newText,
        ignoreWhitespace: ignore,
      },
      priority,
      cacheKey,
      resolve: (value) => resolve(value as ParsedDiff),
      reject,
    };
  }).then(
    (value) => {
      inFlight.delete(cacheKey);
      remember(cacheKey, value);

      return value;
    },
    (error: Error) => {
      inFlight.delete(cacheKey);

      throw error;
    },
  );

  inFlight.set(cacheKey, { promise, job });
  enqueue(job);

  return promise;
}

/** Highlights plain lines (for example expanded context) and returns tokens per line. */
export function highlightLines(path: string, lines: string[]): Promise<Token[][]> {
  return new Promise<Token[][]>((resolve, reject) => {
    enqueue({
      body: { type: "highlight", path, lines },
      priority: "high",
      cacheKey: null,
      resolve: (value) => resolve(value as Token[][]),
      reject,
    });
  });
}

/** Queues files to parse at low priority so switching to them later is instant. */
export function prewarm(inputs: ParseInput[]): void {
  for (const input of inputs) {
    parseFileDiff({ ...input, priority: "low" }).catch(() => undefined);
  }
}

/** Clears the cache and queues, stops all workers, and chooses whether new work uses workers; used by tests. */
export function resetPool(options: { workers: boolean }): void {
  for (const runner of runners.splice(0)) {
    runner.terminate();
  }

  cache.clear();
  inFlight.clear();
  highQueue.length = 0;
  lowQueue.length = 0;
  workersEnabled = options.workers && typeof Worker !== "undefined";
}
