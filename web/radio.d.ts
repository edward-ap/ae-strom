import type { Bridge, Snapshot, LayoutResult } from './contracts.js';
export declare function createRadioUI(
  host: HTMLElement,
  bridge: Bridge,
): {
  ready: Promise<void>;
  getState(): {
    snapshot: Snapshot | null;
    compact: boolean;
    panel: string | null;
    lastPanel: string | null;
    browsedBank: number;
    drafts: Record<string, string>;
  };
  setCompact(value: boolean): Promise<LayoutResult | undefined>;
  showPanel(panel: 'settings' | 'eq' | null): Promise<LayoutResult | undefined>;
  destroy(): void;
};
