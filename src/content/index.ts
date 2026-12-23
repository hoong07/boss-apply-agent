import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { BossAdapter } from '../adapter/bossAdapter';
import { ApplyEngine } from '../engine/applyEngine';
import { SHADOW_HOST_ID } from '../shared/constants';
import { type ExtensionMessage, type ExtensionResponse, sendRuntimeMessage } from '../shared/messages';
import { AppliedRepo } from '../storage/appliedRepo';
import { ConfigRepo } from '../storage/configRepo';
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
  const adapter = new BossAdapter();
  const engine = new ApplyEngine({
    adapter,
    appliedRepo,
    configRepo,
  });

  const host = document.createElement('div');
  host.id = SHADOW_HOST_ID;
  host.style.all = 'initial';
  host.style.position = 'fixed';
  host.style.right = '0';
  host.style.bottom = '0';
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

  let toggleHandler: (() => boolean) | null = null;
  const registerToggle = (handler: () => boolean) => {
    toggleHandler = handler;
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
        return false;
      },
    );
  }

  const root = createRoot(mountNode);
  root.render(
    createElement(FloatingPanel, {
      engine,
      adapter,
      onRegisterToggle: registerToggle,
    }),
  );
}

mountFloatingController();
