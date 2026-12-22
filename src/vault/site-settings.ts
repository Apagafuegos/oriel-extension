import type { FieldKind } from "@/src/protocol/kinds.ts";
import type { SiteRules } from "@/src/protocol/messages.ts";
import { createQueue, type Sealer, type StorageArea } from "./storage.ts";

// What the user has decided for single sites. The list of sites says a lot about a person, so it
// is stored like the vault itself. While the vault is locked, no site has settings.

export const SITE_SETTINGS = "siteSettings";
const MAX_CORRECTIONS = 50;

export interface SiteSettings {
  /** No suggestions in the page. Commands still work, because the user gives them. */
  readonly suggestionsOff?: boolean;
  readonly neverSave?: boolean;
  readonly corrections?: SiteRules["fields"];
}
type Sites = Record<string, SiteSettings>;

export interface SiteSettingsOptions extends Sealer {
  /** `storage.local`. Gets only the sealed settings. */
  readonly area: StorageArea;
}

export function createSiteSettings({ area, seal, open }: SiteSettingsOptions) {
  const enqueue = createQueue();
  async function load(): Promise<Sites> {
    const sealed = (await area.get(SITE_SETTINGS))[SITE_SETTINGS] as string | undefined;
    // Hosts are keys, so the object must not have any inherited ones.
    return Object.assign(
      Object.create(null) as Sites,
      sealed === undefined ? {} : JSON.parse(await open(sealed)),
    );
  }
  const change = (host: string, run: (site: SiteSettings) => SiteSettings) =>
    enqueue(async () => {
      const sites = await load();
      const site = run(sites[host] ?? {});
      const isEmpty = !site.suggestionsOff && !site.neverSave && !site.corrections?.length;
      if (isEmpty) delete sites[host];
      else sites[host] = site;
      await area.set({ [SITE_SETTINGS]: await seal(JSON.stringify(sites)) });
    });
  return {
    get: (host: string): Promise<SiteSettings> =>
      enqueue(async () => (await load())[host] ?? {}).catch(() => ({})),
    /** For the options page. */
    list: (): Promise<Readonly<Sites>> => enqueue(load),
    set: (host: string, settings: Pick<SiteSettings, "suggestionsOff" | "neverSave">) =>
      change(host, (site) => ({ ...site, ...settings })),
    /** `undefined` forgets what the user said about the field. */
    correct: (host: string, selector: string, kind: FieldKind | null | undefined) =>
      change(host, (site) => {
        const others = (site.corrections ?? []).filter((it) => it.selector !== selector);
        const corrections = kind === undefined ? others : [{ selector, kind }, ...others];
        return { ...site, corrections: corrections.slice(0, MAX_CORRECTIONS) };
      }),
    reset: (host: string) => change(host, () => ({})),
  };
}
export type SiteSettingsStore = ReturnType<typeof createSiteSettings>;
