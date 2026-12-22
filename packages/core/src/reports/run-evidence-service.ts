import type { DatabaseInstance } from '@wbfm/database';
import type {
  RunEvidenceChain,
  RunEvidenceChainSummary,
  RunEvidenceExport,
  RunEvidenceFilter,
  RunEvidenceQuery,
  RunEvidenceReport,
} from '@wbfm/shared/schemas';
import { RUN_EVIDENCE_CHAINS } from '@wbfm/shared/schemas';
import { buildRunEvidenceExport } from './run-evidence-export';
import {
  bucketOf,
  mergeBuckets,
  normalizeWindow,
  summarize,
  type Bucket,
} from './run-evidence-buckets';

export interface RunEvidenceService {
  report(query: RunEvidenceQuery): RunEvidenceReport;
  exportReport(query: RunEvidenceQuery, format: 'markdown' | 'csv'): RunEvidenceExport;
}

export function createRunEvidenceService(deps: { db: DatabaseInstance }): RunEvidenceService {
  function report(query: RunEvidenceQuery): RunEvidenceReport {
    const window = normalizeWindow(query);
    const chains: RunEvidenceChain[] =
      query.chain === 'all' ? [...RUN_EVIDENCE_CHAINS] : [query.chain];
    const buckets = new Map<RunEvidenceChain, Bucket>(
      chains.map((chain) => [chain, bucketOf(chain, deps.db, window)]),
    );
    const chainSummaries: RunEvidenceChainSummary[] = chains.map((chain) => ({
      chain,
      ...summarize(buckets.get(chain)!),
    }));
    return {
      from: window.from,
      to: window.to,
      filter: query.chain,
      totals: summarize(mergeBuckets([...buckets.values()])),
      chains: chainSummaries,
    };
  }

  function exportReport(query: RunEvidenceQuery, format: 'markdown' | 'csv'): RunEvidenceExport {
    return buildRunEvidenceExport(report(query), query, format);
  }

  return { report, exportReport };
}

export type { RunEvidenceFilter };
