import type { CalloutSourceIndex } from "./sourceModel";

export interface CalloutEditPlan {
  readonly change: {
    readonly from: number;
    readonly to: number;
    readonly insert: string;
  };
}

export function validateCalloutType(type: string): void {
  if (/^[\p{L}\p{N}_-]+$/u.test(type)) return;
  const error = new Error("CALLOUT_INVALID_TYPE");
  error.name = "CALLOUT_INVALID_TYPE";
  throw error;
}

export function planCalloutTypeChange(
  index: CalloutSourceIndex,
  callout: number,
  type: string,
): CalloutEditPlan | null {
  validateCalloutType(type);
  const header = index.callouts[callout].header;
  if (!header || header.rawType === type) return null;
  return { change: { ...header.type, insert: type } };
}

export function planCalloutRemove(
  index: CalloutSourceIndex,
  callout: number,
): CalloutEditPlan | null {
  const header = index.callouts[callout].header;
  if (!header) return null;
  return {
    change: { from: header.syntax.from, to: header.separator.to, insert: "" },
  };
}
