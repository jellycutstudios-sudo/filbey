import { NextRequest, NextResponse } from 'next/server';
import { getSyncedMenu, PetpoojaMenuPayload, saveSyncedMenu } from '@/lib/petpooja';

/**
 * Petpooja Menu Push Webhook
 * Petpooja POSTs the restaurant catalog (items, variations, addongroups, taxes, discounts)
 * whenever "Menu Trigger" or a POS menu update occurs.
 */
export async function POST(req: NextRequest) {
  try {
    const payload = (await req.json()) as PetpoojaMenuPayload;
    saveSyncedMenu(payload);

    return NextResponse.json({
      success: '1',
      status: 'success',
      message: 'Menu pushed and synced successfully.',
      itemsCount: payload.items?.length ?? 0,
      categoriesCount: payload.categories?.length ?? 0,
      taxesCount: payload.taxes?.length ?? 0,
      addonGroupsCount: payload.addongroups?.length ?? 0,
    });
  } catch (err) {
    console.error('[Petpooja Menu Push error]:', err);
    return NextResponse.json(
      { success: '0', status: 'failed', message: 'Invalid menu push payload.' },
      { status: 400 }
    );
  }
}

/**
 * Inspect the last pushed Petpooja menu & item/variation/addon/tax IDs.
 */
export async function GET() {
  const menu = getSyncedMenu();
  if (!menu) {
    return NextResponse.json({
      synced: false,
      message: 'No menu pushed from Petpooja yet. Click "Menu Trigger" in Petpooja Dashboard.',
    });
  }
  return NextResponse.json({
    synced: true,
    receivedAt: menu.receivedAt,
    restaurants: menu.restaurants || [],
    categoriesCount: menu.categories?.length ?? 0,
    itemsCount: menu.items?.length ?? 0,
    addonGroupsCount: menu.addongroups?.length ?? 0,
    taxes: menu.taxes || [],
    discounts: menu.discounts || [],
    items: (menu.items || []).map((item) => ({
      itemid: item.itemid,
      itemname: item.itemname,
      price: item.price,
      item_tax: item.item_tax,
      variations: (item.variation || []).map((v) => ({
        variationid: v.variationid || v.id,
        name: v.name,
        price: v.price,
      })),
      addonGroupIds: (item.addon || []).map((a) => a.addon_group_id),
    })),
    addongroups: menu.addongroups || [],
  });
}
