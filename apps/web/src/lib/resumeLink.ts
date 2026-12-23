/**
 * Private resume links (Phase 6A STEP 6, Phase 6B STEP 6 popup-hardening).
 * Resume assets are private (Cloudinary "authenticated" delivery): the UI
 * never holds a resume URL. Instead it calls the server for a short-lived
 * (~5 min) download link and opens it in a new tab. No URL is stored in the
 * DOM or app state.
 *
 * Popup-blocker rule (Phase 6B): `window.open` must run SYNCHRONOUSLY inside
 * the click handler. Opening a window after an async fetch is treated by
 * browsers as not user-initiated and gets blocked. So: open the tab first
 * ("about:blank"), fetch the short-lived link, then navigate the tab. If the
 * fetch fails the tab is closed again and the error is reported to the
 * caller's UI state.
 *
 * NOTE: for authenticated Cloudinary assets the generated link is the
 * download endpoint (`fl_attachment`), so browsers may DOWNLOAD the file
 * instead of rendering it inline. That is expected; see README.
 */
export type ApiLike = {
  get<T>(path: string, opts?: { auth?: "protected" | "public" }): Promise<T>;
};

export interface ResumeLinkResponse {
  url: string;
  expiresAt: number;
  asset?: { originalFilename: string; format: string; bytes: number };
}

export type ResumeOpenStatus = "opening" | "opened" | "error";

export interface OpenPrivateResumeOptions {
  /** Called as the flow progresses so the button can show live status. */
  onStatus?: (status: ResumeOpenStatus, message?: string) => void;
}

/**
 * Open a short-lived private resume link in a new tab, popup-blocker safe.
 * Returns true when the link was fetched and handed to the new tab.
 */
export async function openPrivateResume(
  api: ApiLike,
  path: string,
  opts: OpenPrivateResumeOptions = {},
): Promise<boolean> {
  const { onStatus } = opts;
  onStatus?.("opening");
  // MUST stay synchronous with the user gesture: open first, fetch after.
  // NOTE: no "noopener" feature - with it window.open() returns null and we
  // could not navigate the tab. The opener reference is severed explicitly.
  const win = window.open("about:blank", "_blank");
  if (win) win.opener = null;
  try {
    const res = await api.get<ResumeLinkResponse>(path, { auth: "protected" });
    if (win) {
      win.location.href = res.url;
    } else {
      // Even the synchronous open can be denied (very strict settings).
      onStatus?.("error", "Your browser blocked the new tab. Copy the link instead.");
      return false;
    }
    onStatus?.("opened");
    return true;
  } catch (err) {
    win?.close();
    onStatus?.("error", (err as Error).message || "Could not open the resume.");
    return false;
  }
}
