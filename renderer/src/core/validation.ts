/** A result for the selected Version's exact bytes. Paths and profiles stay private. */
export interface VersionValidation {
  status: 'passed' | 'failed' | 'partial' | 'untested';
  reasons: string[];
  structural?: { status: VersionValidation['status']; checks: string[] };
  evidence?: {
    path: string;
    started: string;
    world: string;
    limitations: string[];
    warmupTicks: number;
    measureTicks: number;
    rates: { item: string; delta: number; perHour: number }[];
    watch?: string;
    outside?: number;
    total?: number;
    profile: string;
  };
}
