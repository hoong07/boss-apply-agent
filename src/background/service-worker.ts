import { BOSS_JOB_PAGE_URL, BOSS_ORIGIN } from '../shared/constants';
import type { ExtensionMessage, ExtensionResponse } from '../shared/messages';
import type { EngineStatus } from '../shared/types';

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

chrome.action.onClicked.addListener(async (tab) => {
  try {
    if (tab.id !== undefined && tab.url?.startsWith(BOSS_ORIGIN)) {
      await chrome.tabs.sendMessage(tab.id, { type: 'TOGGLE_PANEL' });
      return;
    }
    await chrome.tabs.create({ url: BOSS_JOB_PAGE_URL });
  } catch (error) {
    console.warn('[Boss Apply Agent] Failed to toggle panel on tab:', error);
  }
});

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

          case 'AI_EVALUATE_JOB_REQUEST':
          case 'AI_PANEL_OPEN_REQUEST': {
            sendResponse({
              ok: false,
              error: 'Phase 3 AI Agent 通道已预留，当前 Phase 1 MVP 尚未启用',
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
