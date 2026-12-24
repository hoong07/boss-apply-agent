import type { ExtensionMessage, ExtensionResponse } from '../shared/messages';
import type { EngineStatus } from '../shared/types';

function enableSidePanelOnActionClick(): void {
  if (typeof chrome !== 'undefined' && chrome.sidePanel?.setPanelBehavior) {
    void chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((error) => {
        console.warn('[Boss Apply Agent] Failed to set side panel behavior:', error);
      });
  }
}

// Required: exact property name is openPanelOnActionClick (no default_popup in manifest)
enableSidePanelOnActionClick();

chrome.runtime.onInstalled.addListener(() => {
  enableSidePanelOnActionClick();
});

function computeBadgePresentation(
  status: EngineStatus,
  appliedCount: number,
  dryRun: boolean,
): { text: string; color: string } {
  switch (status) {
    case 'paused_risk':
      return { text: '!', color: '#dc2626' };
    case 'error':
      return { text: 'ERR', color: '#ea580c' };
    case 'running':
    case 'stopping':
      return {
        text: dryRun ? 'DRY' : appliedCount > 0 ? String(appliedCount) : 'RUN',
        color: dryRun ? '#d97706' : '#0d9488',
      };
    case 'completed':
      return {
        text: appliedCount > 0 ? String(appliedCount) : 'OK',
        color: '#16a34a',
      };
    case 'idle':
    default:
      return { text: '', color: '#0d9488' };
  }
}

chrome.runtime.onMessage.addListener(
  (
    message: ExtensionMessage,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: ExtensionResponse) => void,
  ) => {
    (async () => {
      try {
        switch (message.type) {
          case 'UPDATE_BADGE': {
            const tabId = sender.tab?.id;
            const { text, color } = computeBadgePresentation(
              message.payload.status,
              message.payload.appliedCount,
              message.payload.dryRun,
            );
            await chrome.action.setBadgeText({ tabId, text });
            await chrome.action.setBadgeBackgroundColor({ tabId, color });
            sendResponse({ ok: true });
            return;
          }

          case 'TOGGLE_PANEL':
          case 'RESET_PANEL_POSITION': {
            const [activeTab] = await chrome.tabs.query({
              active: true,
              currentWindow: true,
            });
            if (activeTab?.id === undefined) {
              sendResponse({ ok: false, error: '未找到当前活动标签页' });
              return;
            }
            const tabResp = (await chrome.tabs.sendMessage(activeTab.id, message)) as
              | ExtensionResponse
              | undefined;
            sendResponse(tabResp ?? { ok: true });
            return;
          }

          case 'AI_EVALUATE_JOB_REQUEST':
          case 'AI_PANEL_OPEN_REQUEST': {
            sendResponse({
              ok: false,
              error: 'Phase 3 AI Agent 通道已预留，当前 Phase 2 尚未启用模型推理',
            });
            return;
          }

          default: {
            sendResponse({ ok: false, error: 'Unsupported message type' });
          }
        }
      } catch (error) {
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    })();

    return true;
  },
);
