import { NextRequest, NextResponse } from 'next/server';
import { fetch as undiciFetch, ProxyAgent } from 'undici';
import {
  buildPetpoojaSaveOrderPayload,
  getPetpoojaConfig,
  getSyncedMenuAsync,
  IncomingOrderRequest,
} from '@/lib/petpooja';

let cachedProxyUrl = '';
let cachedProxyAgent: ProxyAgent | undefined;

function getProxyAgent(proxyUrl: string): ProxyAgent | undefined {
  if (!proxyUrl) return undefined;
  if (proxyUrl !== cachedProxyUrl) {
    cachedProxyUrl = proxyUrl;
    cachedProxyAgent = new ProxyAgent(proxyUrl);
  }
  return cachedProxyAgent;
}

/**
 * Relays an order to Petpooja Save Order API.
 * Accepts either our simplified website order payload OR a raw Petpooja Save Order payload.
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const cfg = getPetpoojaConfig();

    if (!cfg.appKey || !cfg.appSecret || !cfg.accessToken || !cfg.restID || !cfg.baseUrl) {
      return NextResponse.json(
        { success: '0', message: 'Petpooja credentials are not configured in environment variables.' },
        { status: 500 }
      );
    }

    const syncedMenu = await getSyncedMenuAsync();
    const payload = body?.orderinfo?.OrderInfo
      ? {
          ...body,
          app_key: body.app_key || cfg.appKey,
          app_secret: body.app_secret || cfg.appSecret,
          access_token: body.access_token || cfg.accessToken,
        }
      : buildPetpoojaSaveOrderPayload(body as IncomingOrderRequest, syncedMenu);

    const saveOrderUrl = `${cfg.baseUrl.replace(/\/$/, '')}/save_order`;
    const dispatcher = getProxyAgent(cfg.proxyUrl);
    const res = dispatcher
      ? await undiciFetch(saveOrderUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          dispatcher,
        })
      : await fetch(saveOrderUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

    const data = await res.json().catch(() => ({
      success: '0',
      message: 'Non-JSON response from Petpooja',
    }));

    const relayedOrderID = payload.orderinfo?.OrderInfo?.Order?.details?.orderID;
    const logPayload = {
      relayedOrderID,
      restID: payload.orderinfo?.OrderInfo?.Restaurant?.details?.restID,
      httpStatus: res.status,
      viaProxy: Boolean(dispatcher),
      response: data,
    };

    if (!res.ok || data?.success !== '1') {
      console.error('[Petpooja Save Order FAILED]', JSON.stringify(logPayload));
    } else {
      console.log('[Petpooja Save Order OK]', JSON.stringify(logPayload));
    }

    return NextResponse.json(
      {
        ...data,
        relayedOrderID,
      },
      { status: res.ok ? 200 : res.status }
    );
  } catch (err) {
    console.error('[Petpooja Save Order error]:', err);
    return NextResponse.json(
      { success: '0', message: 'Failed to relay order to Petpooja.' },
      { status: 500 }
    );
  }
}
