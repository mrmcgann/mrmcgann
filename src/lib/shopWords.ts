// A business's own online shop, connected the Trade Me way (migration 139; register section 88): Trade Me's Trade Runner,
// the free app that connects a seller's e-commerce store to Trade Me. Its products are read; the business chooses which to
// sell on Tyrebiter (new ones can list themselves), and changes their title, description, price and category here without
// changing its shop; their stock stays in step both ways (a sale on Tyrebiter goes to the shop as an order for it to send,
// and one that sells out in the shop comes off Tyrebiter). Shopify and WooCommerce, the two most used in Australia. These
// are its limits, its sums and what it says; the API reads them through shared.json "shops" (Words/Shops.cs): never
// retype them. Pure: no Next, Node or Angular imports.

export type ShopPlatform = "shopify" | "woocommerce";

/** shop_limits(), word for word (unit shops). */
export const SHOP_LIMITS = {
  items: 5000, title: 80, body: 6000, photos: 20, adjustMin: -50, adjustMax: 100, map: 200, syncMinutes: 60, staleHours: 24, stateMinutes: 15,
  orderTries: 8, keepDays: 30, ordersDays: 365, checksAnHour: 6, page: 50,
} as const;

/** What the connection reads and does in each shop, and how. */
export const SHOPIFY = {
  /** the Admin API's version the API speaks */
  version: "2026-10",
  /** its products, their stock (to keep it in step), and orders (to send each sale) */
  scopes: ["read_products", "read_inventory", "write_orders"],
  /** what it's told about as it happens; the rest it reads each hour */
  topics: ["PRODUCTS_CREATE", "PRODUCTS_UPDATE", "PRODUCTS_DELETE", "INVENTORY_LEVELS_UPDATE", "APP_UNINSTALLED"],
  /** a shop's address: its own name at myshopify.com */
  domain: "^[a-z0-9][a-z0-9-]*\\.myshopify\\.com$",
} as const;

export const WOOCOMMERCE = {
  version: "wc/v3",
  topics: ["product.created", "product.updated", "product.deleted", "order.created"],
} as const;

/** Each shop, as the page offers it. */
export const SHOP_PLATFORMS: { key: ShopPlatform; name: string; address: string; example: string; hint: string }[] = [
  { key: "shopify", name: "Shopify", address: "Your shop's Shopify address", example: "your-shop.myshopify.com",
    hint: "It's in Shopify under Settings, then Domains. Your own domain works too, if you type its myshopify.com name." },
  { key: "woocommerce", name: "WooCommerce", address: "Your website's address", example: "https://www.yourshop.com.au",
    hint: "The address of the WordPress site your WooCommerce shop is on. It must start with https." },
];

export const platformName = (p: string | null | undefined) => SHOP_PLATFORMS.find((x) => x.key === p)?.name ?? "";

/**
 * A Shopify shop's address as Shopify gives it (name.myshopify.com), from what a business types: its name, that address,
 * a link to it or its admin ("admin.shopify.com/store/name"). Null for anything else.
 */
export function shopDomain(input: string | null | undefined): string | null {
  let s = String(input ?? "").trim();
  // printable ASCII only (a shop's address never has anything else), so every reader reads it the same
  if (!s || s.length > 200 || /[^\x21-\x7e]/.test(s)) return null;
  s = s.toLowerCase();
  s = s.replace(/^https?:\/\//, "");
  const admin = /^admin\.shopify\.com\/store\/([a-z0-9][a-z0-9-]*)/.exec(s);
  if (admin) return `${admin[1]}.myshopify.com`;
  s = s.replace(/[/?#].*$/, "");
  if (!s.includes(".")) s = `${s}.myshopify.com`;
  return new RegExp(SHOPIFY.domain).test(s) && s.length <= 100 ? s : null;
}

/**
 * A WooCommerce shop's address as a business types it: https, a host name with a dot (never a number), the standard
 * port, no user name; its folder kept (a WordPress site can be in one), less its admin pages. Null for anything else. An
 * http:// address is asked for as https. The API then asks the site where its WordPress is (the address it gives every
 * page), so a link to any page of the shop does.
 */
export function wooAddress(input: string | null | undefined): string | null {
  let s = String(input ?? "").trim();
  if (!s || s.length > 200 || /[^\x21-\x7e]/.test(s)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (u.username || u.password || u.port) return null;
  const host = u.hostname.toLowerCase();
  if (!host.includes(".") || /^[0-9.]+$/.test(host) || host.startsWith("[") || /\.(internal|local|localhost)$/.test(host)) return null;
  const path = u.pathname.replace(/\/(wp-admin|wp-login\.php)(\/.*)?$/i, "").replace(/\/+$/, "");
  if (!/^(\/[A-Za-z0-9._~%-]+)*$/.test(path) || path.length > 100) return null;
  return `https://${host}${path}`;
}

/** How a shop's price is rounded to whole dollars, as the page offers it. */
export const SHOP_ROUNDING: [key: "nearest" | "up" | "down", name: string][] = [
  ["nearest", "To the nearest dollar"], ["up", "Up to the next dollar"], ["down", "Down to the dollar"],
];

/**
 * A shop's price on Tyrebiter in whole dollars (shop_price(), to the cent in whole numbers so both say the same):
 * changed by a whole percentage, then rounded; never under $1 or over $5,000,000. Null for no price.
 */
export function shopPrice(price: number | string | null | undefined, round?: string | null, adjust?: number | null): number | null {
  const p = typeof price === "string" ? Number(price) : price;
  if (p == null || !Number.isFinite(p) || p <= 0) return null;
  // its cents first, as the database rounds them (59.995 is 6000 cents: never a floating-point 5999.4999…)
  const v = Math.round(Number((p * 100).toFixed(6))) * (100 + (adjust ?? 0));
  const d = round === "up" ? Math.ceil(v / 10000) : round === "down" ? Math.floor(v / 10000) : Math.floor((v + 5000) / 10000);
  return Math.max(1, Math.min(5000000, d));
}

/** A product's title with its options ("Brake pads – Front / Ceramic"), cut at a word to 80 characters (shop_title()). */
export function shopTitle(title: string | null | undefined, options?: string | null): string {
  const o = String(options ?? "").trim();
  const s = (String(title ?? "") + (o ? ` – ${o}` : "")).replace(/\s+/g, " ").trim();
  if (s.length <= 80) return s;
  const cut = /^(.{1,80})(?=\s)/.exec(s)?.[1]?.trim();
  return cut || s.slice(0, 80);
}

export type ShopItemState = "on" | "waiting" | "draft" | "coming" | "out" | "untracked" | "gone" | "problem" | "off";

/** What a product is on Tyrebiter now (shop_item_state()), in words. */
export const SHOP_STATES: Record<ShopItemState, string> = {
  on: "On Tyrebiter",
  waiting: "Its photos are coming in",
  draft: "Left as a draft",
  coming: "Listing on the next check",
  out: "None left in your shop",
  untracked: "Your shop doesn't count its stock",
  gone: "No longer for sale in your shop",
  problem: "Can't be listed yet",
  off: "Not on Tyrebiter",
};

/** Why nothing from the shop is listed now (shop_rows()' held), and what to do. */
export const SHOP_HELD: Record<string, string> = {
  stale: "We haven't been able to check your shop's stock for a day, so its listings are off Tyrebiter until we can. They come back once we've read your shop.",
  settings: "Choose your products' category and what kind of parts they are, below, and they'll list.",
  template: "Choose one of your shipping templates below, and your products will list with it.",
  currency: "Your shop's prices aren't in Australian dollars, so nothing can be listed from it.",
  off: "Your shop isn't connected, so its listings are coming off Tyrebiter.",
};

/** What stops the business listing anything from its shop (stock_store()'s reasons, as stock uploads have them). */
export const SHOP_CANT: Record<string, string> = {
  no_store: "Your online shop's products list in your store on Tyrebiter. Set yours up first.",
  not_live: "Your shop's products list once your store is on show: approved by our team and paid for.",
  not_authenticated: "Top up your Tyrebiter balance first: listings go live once your account is authenticated.",
  suspended: "Your account is suspended, so nothing can be listed.",
  in_debt: "Your Tyrebiter balance is in debt. Top up to clear it first.",
  acks: "Accept the stock declarations in your stock settings first: they cover your shop's listings too.",
  gst: "Say whether your business is registered for GST in your stock settings first.",
};

export const SHOP_CANT_LINK = "Your stock settings";

/** The page: /dealer/shop. */
export const SHOP_PAGE = {
  title: "Your online shop",
  menu: "Online shop",
  lede: "Connect your Shopify or WooCommerce shop and sell its car parts and car stereos on Tyrebiter, the way Trade Me's Trade Runner connects a shop to Trade Me. Choose which products to list, and change their title, description, price and category here without changing your shop. Their stock stays in step both ways: a sale on Tyrebiter goes to your shop as an order for you to send, and a product that sells out in your shop comes off Tyrebiter.",
  loading: "Loading…",
  failed: "Your shop didn't load.",
  again: "Try again",
  // connecting
  connectTitle: "Connect your shop",
  connectLede: "You'll go to your shop to approve Tyrebiter, then come back here. It's free: car parts and car stereos list free, with the success fee on each one that sells.",
  platform: "Your shop",
  shopifyOff: "Connecting a Shopify shop isn't open on Tyrebiter yet.",
  agree: "I agree to the seller terms for an online shop (section 11).",
  agreeLink: "Read the seller terms",
  connect: "Go to my shop to approve it",
  going: "Going to your shop…",
  settingsOnly: "Your shop is connected by the business's owner or a manager.",
  needs: "Before your shop's products can list: your store on show, your stock settings finished (GST and the business's declarations), and one of your shipping templates for them.",
  connecting: (name: string) => `Waiting for you to approve Tyrebiter in ${name}. If you closed it, start again.`,
  startAgain: "Start again",
  checking: "Checking the keys your shop gave us. This takes a minute.",
  // where it's up to
  connectedTitle: (name: string) => `Connected: ${name}`,
  since: (day: string) => `Connected on ${day}.`,
  checked: (when: string) => `Last checked ${when}.`,
  reading: "Reading your shop's products…",
  notChecked: "Not checked yet.",
  problem: (why: string) => `We couldn't check your shop last time: ${why}`,
  counts: (c: { all: number; on: number; problems: number }) =>
    `${c.all.toLocaleString("en-AU")} product${c.all === 1 ? "" : "s"} in your shop, ${c.on.toLocaleString("en-AU")} on Tyrebiter` + (c.problems ? `, ${c.problems.toLocaleString("en-AU")} with a problem.` : "."),
  checkNow: "Check my shop now",
  checkingNow: "Checking…",
  checkSoon: "We'll check your shop in the next minute.",
  disconnect: "Disconnect my shop",
  disconnectAsk: "Disconnect your shop? Its listings come off Tyrebiter in the next few minutes, and sales already made stay as they are. You can connect it again any time.",
  disconnectYes: "Yes, disconnect it",
  keep: "Keep it connected",
  disconnected: "Your shop is disconnected. Its listings are coming off Tyrebiter.",
  wooKeys: "In WooCommerce, you can also delete Tyrebiter's key under WooCommerce, Settings, Advanced, then REST API.",
  offWhy: {
    owner: "You disconnected your shop.",
    uninstalled: "Tyrebiter was removed from your shop.",
    failed: "We couldn't reach your shop with the access it gave us.",
    account: "The business's account was closed.",
  } as Record<string, string>,
  offOn: (day: string) => `Disconnected on ${day}.`,
  connectAgain: "Connect it again",
  ownListings: "Your shop's listings are its own: your stock files and software never change them, and they never change yours.",
  fewer: (seen: number, was: number) =>
    `Your shop showed us far fewer products than before (${seen.toLocaleString("en-AU")} of ${was.toLocaleString("en-AU")}), so we haven't taken any off Tyrebiter. We'll look again within the hour.`,
  running: "Your last changes are still going on: they'll be done in a minute or two.",
  synced: (s: { added?: number; changed?: number; down?: number }) => {
    const parts = [s.added ? `${s.added} listed` : "", s.changed ? `${s.changed} changed` : "", s.down ? `${s.down} taken off` : ""].filter(Boolean);
    return parts.length ? `Last time: ${parts.join(", ")}.` : "";
  },
  // settings
  settingsTitle: "How your products list",
  category: "Category",
  kind: "What they are",
  chooseKind: "Choose what they are",
  chooseKindError: "Choose what they are: their category and kind.",
  condition: "New or used",
  conditions: [["new", "New"], ["used", "Used"]] as [string, string][],
  template: "Shipping",
  templateHint: "Each listing takes this shipping template's pick-up, shipping costs and delivery times.",
  noTemplate: "Choose a shipping template",
  templatesLink: "Your shipping templates",
  noTemplates: "You haven't made a shipping template yet.",
  makeTemplate: "Make one",
  auto: "List new products from my shop by themselves",
  autoHint: "Off, each new product waits for you to tick it below.",
  prices: "Prices",
  adjust: "Change my shop's prices by",
  adjustHint: `A whole percentage, from ${SHOP_LIMITS.adjustMin}% to ${SHOP_LIMITS.adjustMax}% (0 keeps them as they are). Your shop's prices don't change.`,
  round: "Then round them",
  example: (from: string, to: string) => `A product at ${from} in your shop lists at ${to}.`,
  types: "Your shop's product types",
  typesHint: "A category for products of each type. Products without one take the category above.",
  typeDefault: "As above",
  save: "Save",
  saving: "Saving…",
  saved: "Saved. Your listings follow it in the next minute.",
  // products
  productsTitle: "Your shop's products",
  shows: [["all", "All"], ["listed", "On Tyrebiter"], ["off", "Not listed"], ["problems", "Problems"], ["out", "Out of stock"]] as [string, string][],
  find: "Find a product",
  findHint: "By its title or SKU",
  none: "None here.",
  noneYet: "We're reading your shop's products. They'll be here in a minute or two.",
  list: "List it",
  unlist: "Take it off",
  listMany: "List these",
  unlistMany: "Take these off",
  picked: (n: number) => `${n} ticked`,
  pick: (title: string) => `Tick ${title}`,
  stock: (n: number | null, tracked: boolean) => (!tracked ? "Stock not counted" : `${(n ?? 0).toLocaleString("en-AU")} in stock`),
  priceLine: (shop: string, here: string | null) => (here ? `${shop} in your shop, ${here} on Tyrebiter` : `${shop} in your shop`),
  sold: (n: number) => `${n.toLocaleString("en-AU")} sold on this listing`,
  view: "See it on Tyrebiter",
  inShop: "See it in your shop",
  change: "Change it for Tyrebiter",
  changeTitle: "On Tyrebiter",
  titleHere: "Title",
  titleHint: "5 to 80 characters. Empty uses your shop's.",
  bodyHere: "Description",
  bodyHint: "20 to 6,000 characters. Empty uses your shop's.",
  priceHere: "Buy Now price",
  priceHint: "Whole dollars. Empty uses your shop's, as your settings change it.",
  categoryHere: "Category",
  categoryDefault: "As your settings say",
  kindLabel: (category: string, kind: string) => `${category}: ${kind}`,
  saveItem: "Save it",
  close: "Close",
  page: (n: number, of: number) => `Page ${n} of ${of}`,
  prev: "Previous",
  next: "Next",
  // orders
  ordersTitle: "Sales sent to your shop",
  ordersLede: "Each sale on Tyrebiter goes to your shop as an order (waiting for payment, as your buyer pays you directly), so you send it from there and your shop's stock stays right. Each one cancelled on Tyrebiter is cancelled there too.",
  noOrders: "No sales yet.",
  orderStatus: {
    waiting: "Going to your shop",
    sent: "In your shop",
    failed: "Couldn't go to your shop: add it there yourself",
    cancel: "Being cancelled in your shop",
    cancelled: "Cancelled in your shop",
    skipped: "Not sent",
  } as Record<string, string>,
  orderLine: (qty: number, title: string, ref: string) => `${qty} × ${title} (${ref})`,
  orderNumber: (n: string) => `Order ${n}`,
  // after coming back from the shop
  back: {
    connected: "Your shop is connected. We're reading its products now: they'll be here in a minute or two.",
    woocommerce: "Thanks. We're checking the keys your shop gave us, and reading its products.",
    expired: "That connection ran out, or didn't start from Tyrebiter. Start again below.",
    refused: "Your shop didn't give Tyrebiter what it needs. Start again, and approve everything it asks for.",
    failed: "We couldn't finish connecting your shop. Try again in a minute.",
    declined: "You didn't approve Tyrebiter in your shop, so it isn't connected.",
  } as Record<string, string>,
};

/** What the API says (shared.json "shops"). */
export const SHOP_SAID = {
  signIn: "Log in to connect your shop.",
  shopifyOff: "Connecting a Shopify shop isn't open on Tyrebiter yet.",
  badShopify: "Give your shop's Shopify address, like your-shop.myshopify.com. It's in Shopify under Settings, then Domains.",
  badWoo: "Give your website's address, like https://www.yourshop.com.au.",
  notWoo: "We couldn't find a WooCommerce shop at that address. Give your WordPress site's own address, like https://www.yourshop.com.au, and check WooCommerce's REST API is on.",
  agree: "Tick that you agree to the seller terms for an online shop.",
  terms: "The seller terms have changed. Reload the page and agree to them again.",
  platform: "Choose Shopify or WooCommerce.",
  badItem: "Choose its category and what kind of part it is.",
  tooMany: "That's a lot of tries in an hour. We check your shop every hour anyway.",
  expired: "That connection ran out, or didn't start from Tyrebiter. Start again from your dealer dashboard.",
  keys: "Tyrebiter needs a key that can read and write your products and orders.",
  orderNote: "Bought on Tyrebiter ({ref}). Your buyer pays you directly, as the sale on Tyrebiter says. Prices include GST.",
  orderTag: "Tyrebiter",
  shippingPickUp: "Pick-up",
  // why a check of the shop didn't work, as the page says it
  why: {
    unreachable: "it didn't answer.",
    address: "its address isn't one we can reach.",
    refused: "it refused the access it gave us.",
    status: "it answered with an error.",
    too_big: "it sent more than we can read at once.",
    throttled: "it asked us to slow down.",
    answer: "we couldn't read its answer.",
  } as Record<string, string>,
  // why a product couldn't be read as one to list
  noPrice: "It has no price in your shop.",
  noVariant: "This option shares its stock with the others, so we can't keep its own stock in step.",
};

// ---------------------------------------------------------------------------------------------------------------------
// What the API answers (GET /api/dealer/shop: dealer_shop(); GET /api/dealer/shop/products: dealer_shop_items())
// ---------------------------------------------------------------------------------------------------------------------

export interface ShopSettings {
  category?: string; kind?: string; condition?: "new" | "used"; template?: number | null; auto?: boolean; round?: "nearest" | "up" | "down"; adjust?: number;
  map?: Record<string, { category: string; kind: string }>;
}

/** How the last sync went: what held the shop's listings back, what stopped the business listing, a read that saw far fewer. */
export interface ShopSyncInfo {
  held?: string | null; cant?: string | null; running?: boolean; fewer?: { seen: number; was: number }; rows?: number; added?: number; changed?: number; down?: number;
  problems?: number; at?: string;
}

export interface ShopLink {
  id: number; platform: ShopPlatform; shop: string; name: string | null; currency: string | null; status: "connecting" | "checking" | "on" | "off";
  settings: ShopSettings; made_at: string; on_at: string | null; synced_at: string | null; read_at: string | null; reading: boolean; problem: string | null;
  failing_since: string | null; sync: ShopSyncInfo | null; off_at: string | null; off_why: string | null; off_note: string | null; made_by: { name: string } | null;
}

export interface ShopCounts { all: number; listed: number; on: number; off: number; problems: number; out: number }

export interface ShopOrder {
  id: number; status: string; quantity: number; number: string | null; problem: string | null; made_at: string; sent_at: string | null; cancelled_at: string | null;
  ref: string; title: string; lot: number;
}

export interface ShopHome {
  access: { role: string; rights: string[] }; link: ShopLink | null; counts: ShopCounts | null; types: { type: string; count: number }[] | null;
  orders: ShopOrder[] | null; templates: { id: number; name: string }[]; ready: { shopify: boolean; woocommerce: boolean }; version: string;
}

export interface ShopItem {
  id: number; title: string; options: string | null; sku: string | null; price: number | null; stock: number | null; tracked: boolean; active: boolean;
  listed: boolean; photo: string | null; url: string | null; type: string | null; body: string | null; my_title: string | null; my_body: string | null;
  my_price: number | null; my_category: string | null; my_kind: string | null; title_here: string; price_here: number | null; category_here: string | null;
  kind_here: string | null; state: ShopItemState; problem: string | null; lot: number | null; lot_status: string | null; sold: number | null;
}

export interface ShopItems { total: number; page: number; per: number; counts: ShopCounts; items: ShopItem[] }
