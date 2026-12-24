import type { EngineStatus, JobSummary } from './types';

export interface TogglePanelMessage {
  type: 'TOGGLE_PANEL';
}

export interface ResetPanelPositionMessage {
  type: 'RESET_PANEL_POSITION';
}

export interface UpdateBadgeMessage {
  type: 'UPDATE_BADGE';
  payload: {
    status: EngineStatus;
    appliedCount: number;
    dryRun: boolean;
  };
}

/** Phase 3 reserved protocol: AI Agent job evaluation via Side Panel / Service Worker. */
export interface AiEvaluateJobRequestMessage {
  type: 'AI_EVALUATE_JOB_REQUEST';
  payload: {
    job: JobSummary;
    jobDescription?: string;
  };
}

/** Phase 3 reserved protocol: Request opening AI Agent Side Panel. */
export interface AiPanelOpenRequestMessage {
  type: 'AI_PANEL_OPEN_REQUEST';
}

export type ExtensionMessage =
  | TogglePanelMessage
  | ResetPanelPositionMessage
  | UpdateBadgeMessage
  | AiEvaluateJobRequestMessage
  | AiPanelOpenRequestMessage;

export interface ExtensionResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

export async function sendRuntimeMessage<TResponse = unknown>(
  message: ExtensionMessage,
): Promise<ExtensionResponse<TResponse>> {
  if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
    return { ok: false, error: 'Chrome runtime unavailable' };
  }
  try {
    const response = (await chrome.runtime.sendMessage(message)) as
      | ExtensionResponse<TResponse>
      | undefined;
    return response ?? { ok: true };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
