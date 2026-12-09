import fs from 'fs';
import path from 'path';
import { MENU_DATA, type Category, type MenuItem } from '@/data/menuData';

export interface PetpoojaTax {
  taxid: string;
  taxname: string;
  tax: string; // e.g. "2.5"
  taxtype?: string;
  active?: string;
}

export interface PetpoojaVariation {
  variationid?: string;
  id?: string;
  name: string;
  price: string;
  active?: string;
  itemallowaddon?: string;
  addon?: Array<{
    addon_group_id: string;
    addon_item_selection_min?: string;
    addon_item_selection_max?: string;
  }>;
}

export interface PetpoojaAddonGroupItem {
  addonitemid: string;
  addonitem_name: string;
  addonitem_price: string;
  active?: string;
}

export interface PetpoojaAddonGroup {
  addongroupid: string;
  addongroup_name: string;
  active?: string;
  addongroupitems?: PetpoojaAddonGroupItem[];
}

export interface PetpoojaMenuItem {
  itemid: string;
  itemname: string;
  price: string;
  active?: string;
  itemdescription?: string;
  item_image_url?: string;
  item_attributeid?: string; // '1' = Veg, '2' = Non-Veg, '24' = Egg
  item_categoryid?: string;
  item_tax?: string; // comma-separated tax IDs, e.g. "11213,20375"
  itemallowvariation?: string;
  variation?: PetpoojaVariation[];
  itemallowaddon?: string;
  addon?: Array<{
    addon_group_id: string;
    addon_item_selection_min?: string;
    addon_item_selection_max?: string;
  }>;
}

export interface PetpoojaMenuPayload {
  success?: string;
  restaurants?: Array<{
    restaurantid?: string;
    details?: {
      menusharingcode?: string;
      restaurantname?: string;
      address?: string;
      contact?: string;
    };
  }>;
  categories?: Array<{
    categoryid: string;
    categoryname: string;
    active?: string;
  }>;
  items?: PetpoojaMenuItem[];
  addongroups?: PetpoojaAddonGroup[];
  taxes?: PetpoojaTax[];
  discounts?: Array<{
    discountid: string;
    discountname: string;
    discounttype: string;
    discount: string;
    active?: string;
  }>;
  receivedAt?: string;
}

const TMP_MENU_PATH = '/tmp/petpooja-menu.json';
const REPO_MENU_PATH = path.join(process.cwd(), 'src', 'data', 'petpooja-menu.json');
const TMP_STOCK_PATH = '/tmp/petpooja-stock.json';
const TMP_OUT_OF_STOCK_PATH = '/tmp/petpooja-out-of-stock.json';
const TMP_STORE_STATUS_PATH = '/tmp/petpooja-store-status.json';
const TMP_CALLBACKS_PATH = '/tmp/petpooja-callbacks.json';

let inMemoryMenu: PetpoojaMenuPayload | null = null;
let inMemoryStoreStatus: { store_status: string; turn_on_time?: string; reason?: string } | null = null;
let inMemoryOutOfStockIds: Set<string> | null = null;

const KV_KEYS = {
  menu: 'petpooja:menu',
  storeStatus: 'petpooja:store_status',
  outOfStock: 'petpooja:out_of_stock',
} as const;

function getKvConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL || '';
  const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '';
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ''), token };
}

async function kvGet<T>(key: string): Promise<T | null> {
  const kv = getKvConfig();
  if (!kv) return null;
  try {
    const res = await fetch(`${kv.url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${kv.token}` },
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: string | null };
    if (!data?.result) return null;
    return JSON.parse(data.result) as T;
  } catch {
    return null;
  }
}

async function kvSet(key: string, value: unknown): Promise<void> {
  const kv = getKvConfig();
  if (!kv) return;
  try {
    await fetch(`${kv.url}/set/${encodeURIComponent(key)}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${kv.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(JSON.stringify(value)),
    });
  } catch {
    // ignore KV write errors so local/tmp fallback still works
  }
}

export function saveSyncedMenu(menu: PetpoojaMenuPayload): void {
  const withTimestamp: PetpoojaMenuPayload = {
    ...menu,
    receivedAt: new Date().toISOString(),
  };
  inMemoryMenu = withTimestamp;
  try {
    fs.writeFileSync(TMP_MENU_PATH, JSON.stringify(withTimestamp, null, 2), 'utf-8');
  } catch {
    // ignore /tmp write errors
  }
  try {
    fs.writeFileSync(REPO_MENU_PATH, JSON.stringify(withTimestamp, null, 2), 'utf-8');
  } catch {
    // expected on read-only serverless environments like Vercel
  }
}

export function getSyncedMenu(): PetpoojaMenuPayload | null {
  if (inMemoryMenu) return inMemoryMenu;
  for (const filePath of [TMP_MENU_PATH, REPO_MENU_PATH]) {
    try {
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf-8');
        const parsed = JSON.parse(raw) as PetpoojaMenuPayload;
        inMemoryMenu = parsed;
        return parsed;
      }
    } catch {
      // ignore parse errors
    }
  }
  return null;
}

export function saveStockUpdate(update: Record<string, unknown>): void {
  try {
    const existing = fs.existsSync(TMP_STOCK_PATH)
      ? JSON.parse(fs.readFileSync(TMP_STOCK_PATH, 'utf-8'))
      : [];
    const list = Array.isArray(existing) ? existing : [];
    list.unshift({ ...update, receivedAt: new Date().toISOString() });
    fs.writeFileSync(TMP_STOCK_PATH, JSON.stringify(list.slice(0, 50), null, 2), 'utf-8');
  } catch {
    // ignore
  }

  // Track active out-of-stock item IDs when type === 'item' (or omitted)
  const itemType = String(update.type || 'item').toLowerCase();
  if (itemType === 'item' && Array.isArray(update.itemID)) {
    const currentSet = getOutOfStockItemIdSet();
    const inStock = Boolean(update.inStock);
    for (const rawId of update.itemID) {
      const id = String(rawId);
      if (inStock) currentSet.delete(id);
      else currentSet.add(id);
    }
    inMemoryOutOfStockIds = currentSet;
    try {
      fs.writeFileSync(TMP_OUT_OF_STOCK_PATH, JSON.stringify(Array.from(currentSet)), 'utf-8');
    } catch {
      // ignore
    }
  }
}

function getOutOfStockItemIdSet(): Set<string> {
  if (inMemoryOutOfStockIds) return new Set(inMemoryOutOfStockIds);
  try {
    if (fs.existsSync(TMP_OUT_OF_STOCK_PATH)) {
      const arr = JSON.parse(fs.readFileSync(TMP_OUT_OF_STOCK_PATH, 'utf-8'));
      if (Array.isArray(arr)) {
        inMemoryOutOfStockIds = new Set(arr.map(String));
        return new Set(inMemoryOutOfStockIds);
      }
    }
  } catch {
    // ignore
  }
  return new Set();
}

export function getOutOfStockItems(): { outOfStockItemIds: string[]; outOfStockItemNames: string[] } {
  const ids = Array.from(getOutOfStockItemIdSet());
  const syncedMenu = getSyncedMenu();
  const names: string[] = [];
  if (ids.length > 0 && syncedMenu?.items?.length) {
    const idSet = new Set(ids);
    for (const item of syncedMenu.items) {
      if (idSet.has(String(item.itemid)) && item.itemname) {
        names.push(item.itemname);
      }
    }
  }
  return { outOfStockItemIds: ids, outOfStockItemNames: names };
}

export function getStoreStatusState(): { store_status: string; turn_on_time?: string; reason?: string } {
  if (inMemoryStoreStatus) return inMemoryStoreStatus;
  try {
    if (fs.existsSync(TMP_STORE_STATUS_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(TMP_STORE_STATUS_PATH, 'utf-8'));
      inMemoryStoreStatus = parsed;
      return parsed;
    }
  } catch {
    // ignore
  }
  return { store_status: '1' };
}

export function setStoreStatusState(state: { store_status: string; turn_on_time?: string; reason?: string }): void {
  inMemoryStoreStatus = state;
  try {
    fs.writeFileSync(TMP_STORE_STATUS_PATH, JSON.stringify(state, null, 2), 'utf-8');
  } catch {
    // ignore
  }
}

export async function saveSyncedMenuAsync(menu: PetpoojaMenuPayload): Promise<void> {
  saveSyncedMenu(menu);
  await kvSet(KV_KEYS.menu, { ...menu, receivedAt: new Date().toISOString() });
}

export async function getSyncedMenuAsync(): Promise<PetpoojaMenuPayload | null> {
  const kvMenu = await kvGet<PetpoojaMenuPayload>(KV_KEYS.menu);
  if (kvMenu?.items?.length) {
    inMemoryMenu = kvMenu;
    return kvMenu;
  }
  return getSyncedMenu();
}

export async function saveStockUpdateAsync(update: Record<string, unknown>): Promise<void> {
  saveStockUpdate(update);
  await kvSet(KV_KEYS.outOfStock, Array.from(getOutOfStockItemIdSet()));
}

export async function getOutOfStockItemsAsync(): Promise<{
  outOfStockItemIds: string[];
  outOfStockItemNames: string[];
}> {
  const kvIds = await kvGet<string[]>(KV_KEYS.outOfStock);
  const ids = Array.isArray(kvIds) ? kvIds.map(String) : Array.from(getOutOfStockItemIdSet());
  if (Array.isArray(kvIds)) {
    inMemoryOutOfStockIds = new Set(ids);
  }
  const syncedMenu = await getSyncedMenuAsync();
  const names: string[] = [];
  if (ids.length > 0 && syncedMenu?.items?.length) {
    const idSet = new Set(ids);
    for (const item of syncedMenu.items) {
      if (idSet.has(String(item.itemid)) && item.itemname) {
        names.push(item.itemname);
      }
    }
  }
  return { outOfStockItemIds: ids, outOfStockItemNames: names };
}

export async function getStoreStatusStateAsync(): Promise<{
  store_status: string;
  turn_on_time?: string;
  reason?: string;
}> {
  const kvStatus = await kvGet<{ store_status: string; turn_on_time?: string; reason?: string }>(
    KV_KEYS.storeStatus
  );
  if (kvStatus?.store_status !== undefined) {
    inMemoryStoreStatus = kvStatus;
    return kvStatus;
  }
  return getStoreStatusState();
}

export async function setStoreStatusStateAsync(state: {
  store_status: string;
  turn_on_time?: string;
  reason?: string;
}): Promise<void> {
  setStoreStatusState(state);
  await kvSet(KV_KEYS.storeStatus, state);
}

export function saveOrderCallback(payload: Record<string, unknown>): void {
  try {
    const existing = fs.existsSync(TMP_CALLBACKS_PATH)
      ? JSON.parse(fs.readFileSync(TMP_CALLBACKS_PATH, 'utf-8'))
      : [];
    const list = Array.isArray(existing) ? existing : [];
    list.unshift({ ...payload, receivedAt: new Date().toISOString() });
    fs.writeFileSync(TMP_CALLBACKS_PATH, JSON.stringify(list.slice(0, 50), null, 2), 'utf-8');
  } catch {
    // ignore
  }
}

export function getOrderCallbacks(): Array<Record<string, unknown>> {
  try {
    if (fs.existsSync(TMP_CALLBACKS_PATH)) {
      return JSON.parse(fs.readFileSync(TMP_CALLBACKS_PATH, 'utf-8'));
    }
  } catch {
    // ignore
  }
  return [];
}

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * Maps website menu names (normalized) to Petpooja production item/variation IDs
 * where the website display name differs from the Petpooja POS item name.
 */
const WEBSITE_TO_PETPOOJA_ALIAS: Record<
  string,
  { itemId: string; variationId?: string; variationName?: string }
> = {
  filbeyclassicmeal: { itemId: '1309427522' },
  '6pcwingsmeal': { itemId: '1307253739' },
  kidschickenmeal: { itemId: '1309849842' },
  snackmeal2pc: { itemId: '1307253735' },
  '2pcsnackmeal': { itemId: '1307253735' },
  filbeyclassicburger: { itemId: '1307253755' },
  doublecrunchburger: { itemId: '1307253763' },
  cheesecrunchburger: { itemId: '1307253761' },
  dynamiteburger: { itemId: '1307253757' },
  vegclassicburger: { itemId: '1307253759' },
  signaturechicken: { itemId: '1309016738' },
  extrapiece1pcchicken: { itemId: '1309016738', variationId: '2479885', variationName: '1 Pcs' },
  '4pcchickenmeal': { itemId: '1307253741' },
  '8pcchickenmeal': { itemId: '1307253737' },
  mixcombostripswings: { itemId: '1307253745' },
  bonelessstrips: { itemId: '164678490' },
  crispywings: { itemId: '164678485' },
  dynamitewings: { itemId: '164678487' },
  garlicdip: { itemId: '1307253787' },
  spicydip: { itemId: '1307253789' },
  periperipopcorn: { itemId: '1321993848' },
  frenchfriesm: { itemId: '1307253805' },
  periperifries: { itemId: '1307253806' },
  freshlemonade: { itemId: '1307253851' },
  coldmiloshake: { itemId: '1307253822' },
  coldcoffeeshake: { itemId: '1307253824' },
  mangoshake: { itemId: '1307253818' },
  chocolateshake: { itemId: '1307253816' },
  strawberryshake: { itemId: '1307253817' },
  vanillashake: { itemId: '1307253814' },
};

export interface IncomingCartItem {
  id?: string;
  name: string;
  priceLabel?: string;
  price: number;
  quantity: number;
  petpoojaItemId?: string;
  variationId?: string;
  variationName?: string;
  addons?: Array<{
    id?: string;
    name: string;
    price: number;
    quantity?: number;
    groupId?: string | number;
    groupName?: string;
  }>;
  itemDiscount?: number;
}

export interface IncomingOrderRequest {
  orderID?: string;
  customer: {
    name: string;
    phone: string;
    email?: string;
    address: string;
    latitude?: number | string;
    longitude?: number | string;
  };
  items: IncomingCartItem[];
  subtotal: number;
  discount?: number;
  discountType?: 'F' | 'P';
  deliveryFee?: number;
  packingCharges?: number;
  gstAmount: number;
  total: number;
  paymentType?: 'COD' | 'CARD' | 'ONLINE';
  instructions?: string;
  scheduledSlot?: string | null;
}

export function getPetpoojaConfig() {
  return {
    appKey: process.env.PETPOOJA_APP_KEY || '',
    appSecret: process.env.PETPOOJA_APP_SECRET || '',
    accessToken: process.env.PETPOOJA_ACCESS_TOKEN || '',
    restID: process.env.PETPOOJA_REST_ID || '',
    baseUrl:
      process.env.PETPOOJA_BASE_URL ||
      'https://pponlineordercb.petpooja.com',
    callbackUrl:
      process.env.PETPOOJA_CALLBACK_URL ||
      'https://www.filbey.in/api/petpooja/order-status',
    proxyUrl: process.env.PETPOOJA_PROXY_URL || process.env.FIXIE_URL || '',
  };
}

function formatISTDateTime(date: Date): { dateStr: string; timeStr: string; fullStr: string } {
  // Format in Asia/Kolkata (IST)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  const dateStr = `${get('year')}-${get('month')}-${get('day')}`;
  const timeStr = `${get('hour')}:${get('minute')}:${get('second')}`;
  return { dateStr, timeStr, fullStr: `${dateStr} ${timeStr}` };
}

export function buildPetpoojaSaveOrderPayload(
  input: IncomingOrderRequest,
  syncedMenuOverride?: PetpoojaMenuPayload | null
) {
  const cfg = getPetpoojaConfig();
  const syncedMenu = syncedMenuOverride ?? getSyncedMenu();
  const now = formatISTDateTime(new Date());

  const clientOrderID =
    input.orderID || `FIL-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;

  // Resolve taxes from synced menu if available, otherwise fallback to standard 2.5% CGST + 2.5% SGST
  const menuTaxes = syncedMenu?.taxes || [];
  const cgstTaxObj = menuTaxes.find((t) => t.taxname?.toUpperCase().includes('CGST') && t.active !== '0');
  const sgstTaxObj = menuTaxes.find((t) => t.taxname?.toUpperCase().includes('SGST') && t.active !== '0');

  const cgstRate = cgstTaxObj ? parseFloat(cgstTaxObj.tax) || 2.5 : 2.5;
  const sgstRate = sgstTaxObj ? parseFloat(sgstTaxObj.tax) || 2.5 : 2.5;
  const cgstId = cgstTaxObj?.taxid || '';
  const sgstId = sgstTaxObj?.taxid || '';

  const discountTotal = Number(input.discount || 0);
  const deliveryCharges = Number(input.deliveryFee || 0);
  const packingCharges = Number(input.packingCharges || 0);

  const rawSubtotal = input.items.reduce((sum, item) => {
    const addonsUnitTotal = (item.addons || []).reduce(
      (s, a) => s + Number(a.price) * Number(a.quantity || 1),
      0
    );
    const unitPriceWithAddons = Number(item.price) + addonsUnitTotal;
    const itemDisc = Number(item.itemDiscount || 0);
    return sum + Math.max(0, unitPriceWithAddons - itemDisc) * item.quantity;
  }, 0);
  const discountFactor =
    rawSubtotal > 0 && discountTotal > 0 ? Math.max(0, (rawSubtotal - discountTotal) / rawSubtotal) : 1;

  let totalCgst = 0;
  let totalSgst = 0;

  const orderItems = input.items.map((item) => {
    const alias = WEBSITE_TO_PETPOOJA_ALIAS[normalizeName(item.name)];
    const targetItemId = item.petpoojaItemId || alias?.itemId;

    const matchedMenuItem = syncedMenu?.items?.find(
      (m) =>
        (targetItemId && m.itemid === targetItemId) ||
        normalizeName(m.itemname) === normalizeName(item.name)
    );

    const itemId = targetItemId || matchedMenuItem?.itemid || item.id || item.name;

    // Match variation if priceLabel or variationName is provided
    let variationId = item.variationId || alias?.variationId || '';
    let variationName = item.variationName || alias?.variationName || item.priceLabel || '';
    if (!variationId && variationName && matchedMenuItem?.variation?.length) {
      const strippedVar = variationName.replace(/\([^)]*\)/g, '');
      const matchedVar =
        matchedMenuItem.variation.find(
          (v) => normalizeName(v.name) === normalizeName(variationName)
        ) ||
        matchedMenuItem.variation.find(
          (v) => normalizeName(v.name) === normalizeName(strippedVar)
        );
      if (matchedVar) {
        variationId = matchedVar.variationid || matchedVar.id || '';
        variationName = matchedVar.name;
      }
    }

    // Match addons
    const addonDetails = (item.addons || []).map((addon) => {
      let addonId = addon.id || '';
      let groupId = addon.groupId ?? '';
      let groupName = addon.groupName || 'Add-ons';

      if ((!addonId || !groupId) && syncedMenu?.addongroups?.length) {
        for (const grp of syncedMenu.addongroups) {
          const found = grp.addongroupitems?.find(
            (ai) => normalizeName(ai.addonitem_name) === normalizeName(addon.name)
          );
          if (found) {
            addonId = addonId || found.addonitemid;
            groupId = groupId || grp.addongroupid;
            groupName = grp.addongroup_name || groupName;
            break;
          }
        }
      }

      return {
        id: String(addonId || addon.name),
        name: addon.name,
        group_name: groupName,
        price: Number(addon.price).toFixed(2),
        group_id: groupId ? Number(groupId) || groupId : 0,
        quantity: String(addon.quantity || 1),
      };
    });

    const addonsUnitTotal = (item.addons || []).reduce(
      (sum, a) => sum + Number(a.price) * Number(a.quantity || 1),
      0
    );
    const unitPriceWithAddons = Number(item.price) + addonsUnitTotal;
    const itemDiscount = Number(item.itemDiscount || 0);
    const finalUnitPrice = Math.max(0, unitPriceWithAddons - itemDiscount);
    const lineTaxable = finalUnitPrice * item.quantity * discountFactor;

    const itemCgst = Number(((lineTaxable * cgstRate) / 100).toFixed(2));
    const itemSgst = Number(((lineTaxable * sgstRate) / 100).toFixed(2));
    totalCgst += itemCgst;
    totalSgst += itemSgst;

    return {
      id: String(itemId),
      name: matchedMenuItem?.itemname || item.name,
      tax_inclusive: false,
      gst_liability: 'restaurant',
      item_tax: [
        {
          id: cgstId,
          name: 'CGST',
          tax_percentage: String(cgstRate),
          amount: itemCgst.toFixed(2),
        },
        {
          id: sgstId,
          name: 'SGST',
          tax_percentage: String(sgstRate),
          amount: itemSgst.toFixed(2),
        },
      ],
      item_discount: itemDiscount > 0 ? itemDiscount.toFixed(2) : '',
      price: unitPriceWithAddons.toFixed(2),
      final_price: finalUnitPrice.toFixed(2),
      quantity: String(item.quantity),
      description: '',
      variation_name: variationName,
      variation_id: String(variationId),
      AddonItem: {
        details: addonDetails,
      },
    };
  });

  const computedTaxTotal = Number((totalCgst + totalSgst).toFixed(2));
  const taxTotal = input.gstAmount > 0 ? Number(input.gstAmount.toFixed(2)) : computedTaxTotal;
  const finalCgst = Number((taxTotal / 2).toFixed(2));
  const finalSgst = Number((taxTotal - finalCgst).toFixed(2));

  return {
    app_key: cfg.appKey,
    app_secret: cfg.appSecret,
    access_token: cfg.accessToken,
    orderinfo: {
      OrderInfo: {
        Restaurant: {
          details: {
            res_name: 'Filbey Fried Chicken & Burgers',
            address: '2nd Main Rd, Perungudi, OMR, Chennai 600096',
            contact_information: '8122356144',
            restID: cfg.restID,
          },
        },
        Customer: {
          details: {
            email: input.customer.email || '',
            name: input.customer.name,
            address: input.customer.address,
            phone: input.customer.phone,
            latitude: input.customer.latitude ? String(input.customer.latitude) : '12.959542',
            longitude: input.customer.longitude ? String(input.customer.longitude) : '80.244252',
          },
        },
        Order: {
          details: {
            orderID: clientOrderID,
            preorder_date: now.dateStr,
            preorder_time: now.timeStr,
            service_charge: '0',
            sc_tax_amount: '0',
            delivery_charges: deliveryCharges.toFixed(2),
            dc_tax_percentage: '0',
            dc_tax_amount: '0',
            dc_gst_details: [
              { gst_liable: 'vendor', amount: '0' },
              { gst_liable: 'restaurant', amount: '0' },
            ],
            packing_charges: packingCharges.toFixed(2),
            pc_tax_amount: '0',
            pc_tax_percentage: '0',
            pc_gst_details: [
              { gst_liable: 'vendor', amount: '0' },
              { gst_liable: 'restaurant', amount: '0' },
            ],
            order_type: 'H',
            advanced_order: input.scheduledSlot ? 'Y' : 'N',
            urgent_order: false,
            urgent_time: 20,
            payment_type: input.paymentType || 'COD',
            table_no: '',
            no_of_persons: '0',
            discount_total: discountTotal > 0 ? discountTotal.toFixed(2) : '0',
            tax_total: taxTotal.toFixed(2),
            discount_type: input.discountType || 'F',
            total: Number(input.total).toFixed(2),
            description: [
              input.instructions || '',
              input.scheduledSlot ? `Scheduled: ${input.scheduledSlot}` : '',
            ]
              .filter(Boolean)
              .join(' | '),
            created_on: now.fullStr,
            enable_delivery: 1,
            min_prep_time: 20,
            callback_url: cfg.callbackUrl,
            collect_cash: (input.paymentType || 'COD') === 'COD' ? Number(input.total).toFixed(2) : '0',
          },
        },
        OrderItem: {
          details: orderItems,
        },
        Tax: {
          details: [
            {
              id: cgstId,
              title: 'CGST',
              type: 'P',
              price: String(cgstRate),
              tax: finalCgst.toFixed(2),
              restaurant_liable_amt: finalCgst.toFixed(2),
            },
            {
              id: sgstId,
              title: 'SGST',
              type: 'P',
              price: String(sgstRate),
              tax: finalSgst.toFixed(2),
              restaurant_liable_amt: finalSgst.toFixed(2),
            },
          ],
        },
        ...(discountTotal > 0
          ? {
              Discount: {
                details: [
                  {
                    id: '1',
                    title: 'Direct Order Discount',
                    type: input.discountType || 'F',
                    price: discountTotal.toFixed(2),
                  },
                ],
              },
            }
          : {}),
      },
      udid: '',
      device_type: 'Web',
    },
  };
}

const FALLBACK_MENU_IMAGE = '/images/menu/filbey-classic-meal.jpg';

/**
 * Merges curated `MENU_DATA` (photos, badges, descriptions) with any new active items
 * pushed from Petpooja POS that are not yet represented in `MENU_DATA`.
 */
export function buildHybridWebsiteMenu(syncedMenu: PetpoojaMenuPayload | null): Category[] {
  const baseCategories: Category[] = MENU_DATA.map((cat) => ({
    ...cat,
    items: cat.items.map((item) => ({ ...item })),
  }));

  if (!syncedMenu?.items?.length) {
    return baseCategories;
  }

  // Track Petpooja item IDs and normalized names already represented in MENU_DATA
  const representedIds = new Set<string>();
  const representedNames = new Set<string>();
  for (const cat of baseCategories) {
    for (const item of cat.items) {
      const norm = normalizeName(item.name);
      representedNames.add(norm);
      const alias = WEBSITE_TO_PETPOOJA_ALIAS[norm];
      if (alias?.itemId) {
        representedIds.add(String(alias.itemId));
      }
    }
  }

  const ppCategoryMap = new Map<string, string>();
  for (const c of syncedMenu.categories || []) {
    if (c.categoryid && c.categoryname) {
      ppCategoryMap.set(String(c.categoryid), c.categoryname);
    }
  }

  const extraByCategory = new Map<string, MenuItem[]>();

  for (const ppItem of syncedMenu.items) {
    if (ppItem.active === '0') continue;
    const itemId = String(ppItem.itemid || '');
    const normPpName = normalizeName(ppItem.itemname || '');
    if (!itemId || !ppItem.itemname) continue;
    if (representedIds.has(itemId) || representedNames.has(normPpName)) continue;

    const activeVariations = (ppItem.variation || [])
      .filter((v) => v.active !== '0' && parseFloat(v.price) > 0)
      .map((v) => ({
        label: v.name,
        price: Math.round(parseFloat(v.price)),
      }));

    const basePrice = Math.round(parseFloat(ppItem.price || '0'));
    if (activeVariations.length === 0 && (!Number.isFinite(basePrice) || basePrice <= 0)) {
      continue;
    }

    const newMenuItem: MenuItem = {
      name: ppItem.itemname,
      desc: ppItem.itemdescription || '',
      ...(activeVariations.length > 0 ? { prices: activeVariations } : { price: basePrice }),
      image: ppItem.item_image_url || FALLBACK_MENU_IMAGE,
      isVeg: ppItem.item_attributeid === '1',
      availableForDelivery: true,
    };

    const ppCatName = ppItem.item_categoryid
      ? ppCategoryMap.get(String(ppItem.item_categoryid)) || ''
      : '';

    // Try matching an existing curated category by normalized title
    const existingCat = ppCatName
      ? baseCategories.find((c) => normalizeName(c.title) === normalizeName(ppCatName))
      : undefined;

    if (existingCat) {
      existingCat.items.push(newMenuItem);
    } else {
      const targetTitle = ppCatName || 'More from Kitchen';
      const bucket = extraByCategory.get(targetTitle) || [];
      bucket.push(newMenuItem);
      extraByCategory.set(targetTitle, bucket);
    }
  }

  for (const [title, items] of extraByCategory.entries()) {
    baseCategories.push({
      id: `petpooja-${normalizeName(title) || 'more'}`,
      title,
      icon: 'restaurant',
      items,
    });
  }

  return baseCategories;
}

export async function getHybridWebsiteMenuAsync(): Promise<Category[]> {
  const syncedMenu = await getSyncedMenuAsync();
  return buildHybridWebsiteMenu(syncedMenu);
}
