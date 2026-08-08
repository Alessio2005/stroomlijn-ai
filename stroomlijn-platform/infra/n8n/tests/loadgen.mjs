/**
 * Stroomlijn AI - HTTP loadgenerator voor de n8n-stresstest.
 *
 * Houdt een vast aantal requests "in flight" (closed-loop) voor een vaste duur
 * en rapporteert doorvoer, latency-percentielen en foutverdeling als JSON.
 *
 * Bewust zonder dependencies: node:http met keep-alive agent.
 *
 * Gebruik:
 *   node loadgen.mjs --url http://localhost:5678/webhook/x --concurrency 50 --duration 60
 */
import http from 'node:http';
import { performance } from 'node:perf_hooks';

const args = Object.fromEntries(
	process.argv.slice(2).reduce((acc, cur, i, arr) => {
		if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1]]);
		return acc;
	}, []),
);

const URL_ = args.url;
const CONCURRENCY = Number(args.concurrency ?? 25);
const DURATION_MS = Number(args.duration ?? 30) * 1000;
const WARMUP_MS = Number(args.warmup ?? 3) * 1000;

if (!URL_) {
	console.error('--url is verplicht');
	process.exit(2);
}

// Meerdere komma-gescheiden URLs worden round-robin verdeeld. Nodig om load
// over meerdere webhook-processen te spreiden (die luisteren elk op een eigen poort).
const targets = URL_.split(',')
	.map((s) => s.trim())
	.filter(Boolean)
	.map((s) => new URL(s));

const agent = new http.Agent({
	keepAlive: true,
	maxSockets: CONCURRENCY,
	maxFreeSockets: CONCURRENCY,
});

const latencies = [];
const statusCounts = new Map();
const errorCounts = new Map();
let sent = 0;
let ok = 0;
let failed = 0;
let counting = false;

function once(seq) {
	return new Promise((resolve) => {
		const payload = JSON.stringify({
			marker: `stress-${seq}`,
			seq,
			ts: Date.now(),
		});
		const u = targets[seq % targets.length];
		const t0 = performance.now();
		const req = http.request(
			{
				hostname: u.hostname,
				port: u.port,
				path: u.pathname + u.search,
				method: 'POST',
				agent,
				headers: {
					'content-type': 'application/json',
					'content-length': Buffer.byteLength(payload),
				},
			},
			(res) => {
				// body moet gelezen worden, anders komt de socket niet vrij
				res.resume();
				res.on('end', () => {
					const dt = performance.now() - t0;
					if (counting) {
						latencies.push(dt);
						statusCounts.set(res.statusCode, (statusCounts.get(res.statusCode) ?? 0) + 1);
						if (res.statusCode >= 200 && res.statusCode < 300) ok++;
						else failed++;
					}
					resolve();
				});
			},
		);
		req.on('error', (e) => {
			if (counting) {
				failed++;
				errorCounts.set(e.code ?? e.message, (errorCounts.get(e.code ?? e.message) ?? 0) + 1);
			}
			resolve();
		});
		req.setTimeout(120_000, () => req.destroy(new Error('ETIMEDOUT_CLIENT')));
		req.write(payload);
		req.end();
	});
}

async function worker(stopAt) {
	while (performance.now() < stopAt) {
		const seq = sent++;
		await once(seq);
	}
}

function pct(sorted, p) {
	if (!sorted.length) return null;
	const i = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
	return Number(sorted[i].toFixed(2));
}

const startWall = Date.now();
const warmEnd = performance.now() + WARMUP_MS;
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(warmEnd)));

// meting begint pas na warm-up, zodat JIT en connectiepool warm zijn
const sentBeforeCount = sent;
counting = true;
const measureStart = performance.now();
const stopAt = measureStart + DURATION_MS;
await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(stopAt)));
const elapsedMs = performance.now() - measureStart;
counting = false;

latencies.sort((a, b) => a - b);
const measured = sent - sentBeforeCount;

console.log(
	JSON.stringify(
		{
			url: URL_,
			concurrency: CONCURRENCY,
			warmupSec: WARMUP_MS / 1000,
			durationSec: Number((elapsedMs / 1000).toFixed(2)),
			startedAt: new Date(startWall).toISOString(),
			requests: measured,
			ok,
			failed,
			rps: Number((measured / (elapsedMs / 1000)).toFixed(1)),
			latencyMs: {
				min: pct(latencies, 0),
				p50: pct(latencies, 50),
				p90: pct(latencies, 90),
				p95: pct(latencies, 95),
				p99: pct(latencies, 99),
				max: latencies.length ? Number(latencies[latencies.length - 1].toFixed(2)) : null,
				avg: latencies.length
					? Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(2))
					: null,
			},
			statusCounts: Object.fromEntries(statusCounts),
			errorCounts: Object.fromEntries(errorCounts),
		},
		null,
		2,
	),
);
