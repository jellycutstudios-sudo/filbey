import { NextRequest, NextResponse } from 'next/server';
import {
  getHybridWebsiteMenuAsync,
  getSyncedMenuAsync,
  PetpoojaMenuPayload,
  saveSyncedMenuAsync,
} from '@/lib/petpooja';

/**
 * Petpooja Menu Push Webhook
 * Petpooja POSTs the restaurant catalog (items, variations, addongroups, taxes, discounts)
 * whenever "Menu Trigger" or a POS menu update occurs.
 */
export async function POST(req: NextRequest) {
  try {
    const payload = (await req.json()) as PetpoojaMenuPayload;
    await saveSyncedMenuAsync(payload);

    console.log(
      '[Petpooja Menu Push]',
      JSON.stringify({
        restaurants: payload.restaurants?.map((r) => ({
          id: r.restaurantid,
          code: r.details?.menusharingcode,
          name: r.details?.restaurantname,
        })),
        taxes: payload.taxes?.map((t) => ({ id: t.taxid, name: t.taxname, tax: t.tax })),
        discounts: payload.discounts?.map((d) => ({
          id: d.discountid,
          name: d.discountname,
          type: d.discounttype,
          discount: d.discount,
        })),
        addongroups: payload.addongroups?.map((g) => ({
          id: g.addongroupid,
          name: g.addongroup_name,
          items: g.addongroupitems?.map((ai) => ({
            id: ai.addonitemid,
            name: ai.addonitem_name,
            price: ai.addonitem_price,
          })),
        })),
        items: payload.items?.map((i) => ({
          id: i.itemid,
          name: i.itemname,
          price: i.price,
          tax: i.item_tax,
          variations: i.variation?.map((v) => ({
            id: v.variationid || v.id,
            name: v.name,
            price: v.price,
          })),
          addonGroups: i.addon?.map((a) => a.addon_group_id),
        })),
      })
    );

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
export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get('format') === 'website') {
    const categories = await getHybridWebsiteMenuAsync();
    return NextResponse.json({ categories });
  }

  const menu = await getSyncedMenuAsync();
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
