import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { BossAdapter } from '../adapter/bossAdapter';
import { ApplyEngine } from '../engine/applyEngine';
import { SHADOW_HOST_ID, STORAGE_KEYS } from '../shared/constants';
import type { FilterConfig } from '../shared/filterTypes';
import { type ExtensionMessage, type ExtensionResponse, sendRuntimeMessage } from '../shared/messages';
import { AppliedRepo } from '../storage/appliedRepo';
import { ConfigRepo } from '../storage/configRepo';
import { FilterConfigRepo } from '../storage/filterConfigRepo';
import { FilterStatsRepo } from '../storage/filterStatsRepo';
import { PanelPositionRepo } from '../storage/panelPositionRepo';
import { createDefaultStorageAdapter } from '../storage/storageAdapter';
import { FloatingPanel } from './ui/FloatingPanel';
import panelCss from './ui/panel.css?inline';

function mountFloatingController(): void {
  if (!window.location.hostname.endsWith('zhipin.com')) {
    return;
  }

  if (document.getElementById(SHADOW_HOST_ID)) {
    return;
  }

  const storage = createDefaultStorageAdapter();
  const configRepo = new ConfigRepo(storage);
  const appliedRepo = new AppliedRepo(storage);
  const filterConfigRepo = new FilterConfigRepo(storage);
  const filterStatsRepo = new FilterStatsRepo(storage);
  const panelPositionRepo = new PanelPositionRepo(storage);
  const adapter = new BossAdapter();
  const engine = new ApplyEngine({
    adapter,
    appliedRepo,
    configRepo,
    filterConfigRepo,
    filterStatsRepo,
  });

  const host = document.createElement('div');
  host.id = SHADOW_HOST_ID;
  host.style.all = 'initial';
  host.style.position = 'fixed';
  host.style.inset = '0';
  host.style.zIndex = '2147483640';
  host.style.pointerEvents = 'none';

  const shadowRoot = host.attachShadow({ mode: 'open' });

  const styleEl = document.createElement('style');
  styleEl.textContent = panelCss;
  shadowRoot.appendChild(styleEl);

  const mountNode = document.createElement('div');
  mountNode.className = 'baa-mount';
  shadowRoot.appendChild(mountNode);

  document.documentElement.appendChild(host);

  let lastBadgeSignature = '';
  engine.subscribe((snapshot) => {
    const count = snapshot.config.dryRun
      ? snapshot.stats.dryRunCount
      : snapshot.stats.appliedCount;
    const signature = `${snapshot.status}:${count}:${snapshot.config.dryRun}`;
    if (signature === lastBadgeSignature) {
      return;
    }
    lastBadgeSignature = signature;
    void sendRuntimeMessage({
      type: 'UPDATE_BADGE',
      payload: {
        status: snapshot.status,
        appliedCount: count,
        dryRun: snapshot.config.dryRun,
      },
    });
  });

  void engine.init();

  // Real-time two-way sync with Side Panel via chrome.storage.onChanged
  if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local') {
        return;
      }
      const filterChange = changes[STORAGE_KEYS.FILTER_CONFIG];
      if (filterChange?.newValue) {
        engine.applyExternalFilterConfig(filterChange.newValue as FilterConfig);
      }
    });
  }

  let toggleHandler: (() => boolean) | null = null;
  let resetPositionHandler: (() => Promise<void>) | null = null;
  const registerToggle = (handler: () => boolean) => {
    toggleHandler = handler;
  };
  const registerResetPosition = (handler: () => Promise<void>) => {
    resetPositionHandler = handler;
  };

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener(
      (
        message: ExtensionMessage,
        _sender: chrome.runtime.MessageSender,
        sendResponse: (response: ExtensionResponse) => void,
      ) => {
        if (message.type === 'TOGGLE_PANEL') {
          const visible = toggleHandler ? toggleHandler() : true;
          sendResponse({ ok: true, data: { visible } });
          return true;
        }
        if (message.type === 'RESET_PANEL_POSITION') {
          (async () => {
            if (resetPositionHandler) {
              await resetPositionHandler();
            } else {
              await panelPositionRepo.clear();
            }
            sendResponse({ ok: true });
          })();
          return true;
        }
        return false;
      },
    );
  }

  const root = createRoot(mountNode);
  root.render(
    createElement(FloatingPanel, {
      engine,
      adapter,
      positionRepo: panelPositionRepo,
      onRegisterToggle: registerToggle,
      onRegisterResetPosition: registerResetPosition,
    }),
  );
}

mountFloatingController();
