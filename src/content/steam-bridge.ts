/**
 * Ponte isolada executada em world: 'MAIN' exclusivamente em https://store.steampowered.com/*
 * via chrome.scripting.executeScript({ files: ['/content/steam-bridge.js'], world: 'MAIN' }).
 */

interface SteamBridgeCommand {
  op: 'addLicense' | 'ageCheck' | 'registerKey';
  subId?: number;
}

async function executeSteamMainBridge(): Promise<void> {
  const root = document.documentElement;
  const raw = root?.dataset?.fgcSteamCmd;
  if (!raw) return;
  delete root.dataset.fgcSteamCmd;

  let cmd: SteamBridgeCommand;
  try {
    cmd = JSON.parse(raw) as SteamBridgeCommand;
  } catch {
    root.dataset.fgcSteamRes = 'failed';
    return;
  }

  if (cmd.op === 'registerKey') {
    const agree = document.getElementById('accept_ssa') as HTMLInputElement | null;
    const registerFn = (window as unknown as { RegisterProductKey?: () => void })
      .RegisterProductKey;
    if (!agree || typeof registerFn !== 'function') {
      root.dataset.fgcSteamRes = 'false';
      return;
    }
    agree.checked = true;
    registerFn();
    root.dataset.fgcSteamRes = 'true';
    return;
  }

  if (cmd.op === 'ageCheck') {
    const daySelect = document.querySelector<HTMLSelectElement>('#ageDay');
    if (daySelect) daySelect.value = '1';
    const monthSelect = document.querySelector<HTMLSelectElement>('#ageMonth');
    if (monthSelect) monthSelect.value = 'January';
    const yearSelect = document.querySelector<HTMLSelectElement>('#ageYear');
    if (yearSelect) yearSelect.value = '1990';

    const viewBtn = document.querySelector<HTMLElement>(
      '#view_product_page_btn, [onclick*="ViewProductPage"], #agegate_box .btnv6_blue_hoverfade',
    );
    if (viewBtn) {
      viewBtn.click();
      root.dataset.fgcSteamRes = 'submitted';
      return;
    }
    const form = document.querySelector<HTMLFormElement>('#agecheck_form');
    if (form) {
      form.submit();
      root.dataset.fgcSteamRes = 'submitted';
      return;
    }
    root.dataset.fgcSteamRes = 'no_form';
    return;
  }

  if (cmd.op === 'addLicense' && typeof cmd.subId === 'number') {
    const subId = cmd.subId;
    const form =
      document.querySelector<HTMLFormElement>(`form[name="add_to_cart_${subId}"]`) ??
      document.querySelector<HTMLFormElement>(`form[name="add_to_account_${subId}"]`);
    const action = form?.getAttribute('action') ?? '';
    if (!form || !action.includes('/freelicense/')) {
      root.dataset.fgcSteamRes = 'no_form';
      return;
    }

    const body = new URLSearchParams();
    for (const [key, value] of new FormData(form)) {
      if (typeof value === 'string') {
        body.append(key, value);
      }
    }

    try {
      const res = await fetch(action, {
        method: 'POST',
        body,
        credentials: 'same-origin',
        signal: AbortSignal.timeout(30_000),
      });
      if (res.redirected && new URL(res.url).pathname.startsWith('/login')) {
        root.dataset.fgcSteamRes = 'signed_out';
        return;
      }
      root.dataset.fgcSteamRes = res.ok ? 'sent' : 'failed';
    } catch {
      root.dataset.fgcSteamRes = 'failed';
    }
  }
}

void executeSteamMainBridge();
